"""Guests' minibar orders, for the host: the list, accept, invoice sent, paid,
delivered, cancel.

Seeing them goes with bookings:read, handling them with bookings:write.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.inventory.guest_orders import GuestOrderService, ServicesClosedError
from app.application.inventory.guest_services import ServiceUnavailableError
from app.domain.auth.permissions import Permission
from app.domain.inventory.entities import GuestOrder, OrderPaymentStatus, OrderStatus
from app.infrastructure.database import get_session
from app.infrastructure.repositories.booking import SqlBookingRepository, SqlGuestRepository
from app.infrastructure.repositories.property import SqlPropertyRepository
from app.presentation.api.deps import Principal, get_company_id, get_principal, require
from app.presentation.api.v1.public import guest_orders, service_unavailable
from app.presentation.schemas.guest_orders import (
    GuestOrderDeliver,
    GuestOrderPaid,
    GuestOrderResponse,
    StaffOrderCreate,
    StaffServiceOffer,
)

guest_order_router = APIRouter(prefix="/guest-orders", tags=["guest-orders"])

_read = [Depends(require(Permission.BOOKINGS_READ))]
_write = [Depends(require(Permission.BOOKINGS_WRITE))]


async def _responses(session: AsyncSession, orders: list[GuestOrder]) -> list[GuestOrderResponse]:
    """With the flat's and the guest's names, looked up once each."""
    props, bookings, guests = SqlPropertyRepository(session), SqlBookingRepository(session), SqlGuestRepository(session)
    flats: dict[uuid.UUID, str | None] = {}
    names: dict[uuid.UUID, tuple[str | None, str | None]] = {}
    out = []
    for order in orders:
        if order.property_id not in flats:
            prop = await props.get_by_id(order.property_id)
            flats[order.property_id] = prop.internal_name or prop.name if prop else None
        if order.booking_id not in names:
            booking = await bookings.get_by_id(order.booking_id)
            guest = await guests.get_by_id(booking.guest_id) if booking else None
            names[order.booking_id] = (guest.name, guest.phone) if guest else (None, None)
        out.append(
            GuestOrderResponse.model_validate(order, from_attributes=True).model_copy(
                update={
                    "property_name": flats[order.property_id],
                    "guest_name": names[order.booking_id][0],
                    "guest_phone": names[order.booking_id][1],
                }
            )
        )
    return out


async def _handled(session: AsyncSession, call) -> GuestOrderResponse:
    try:
        order = await call
    except LookupError:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    await session.commit()
    return (await _responses(session, [order]))[0]


@guest_order_router.get("", response_model=list[GuestOrderResponse], dependencies=_read)
async def list_orders(
    status_: OrderStatus | None = Query(default=None, alias="status"),
    booking_id: uuid.UUID | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    service: GuestOrderService = guest_orders(session)
    if booking_id is not None:
        of_booking = await service.list_for_booking(company_id, booking_id)
        return await _responses(session, [o for o in of_booking if status_ is None or o.status == status_])
    return await _responses(session, list(await service.list(company_id, status=status_)))


@guest_order_router.get("/services", response_model=list[StaffServiceOffer], dependencies=_read)
async def booking_services(
    booking_id: uuid.UUID = Query(),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """The services the host may add to this booking, with why one cannot be had now."""
    try:
        offers = await guest_orders(session).offers_for_booking(company_id, booking_id)
    except LookupError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    return [StaffServiceOffer.from_offer(o) for o in offers]


@guest_order_router.post("", response_model=GuestOrderResponse, status_code=201, dependencies=_write)
async def add_services(
    body: StaffOrderCreate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    """The host's staff adds services to a booking: the order is confirmed at once and
    the guest is not notified."""
    try:
        order = await guest_orders(session).place_by_staff(
            company_id, body.booking_id, body.product_ids, principal.actor_id, body.billing
        )
    except LookupError:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")
    except ServiceUnavailableError as e:
        await session.rollback()
        raise service_unavailable(e)
    except ServicesClosedError as e:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e))
    await session.commit()
    return (await _responses(session, [order]))[0]


@guest_order_router.post("/{order_id}/accept", response_model=GuestOrderResponse, dependencies=_write)
async def accept_order(
    order_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    return await _handled(session, guest_orders(session).accept(company_id, order_id, principal.actor_id))


@guest_order_router.post("/{order_id}/invoiced", response_model=GuestOrderResponse, dependencies=_write)
async def order_invoiced(
    order_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    """The host sent the Kaspi invoice to the guest's phone; the order waits for payment."""
    return await _handled(session, guest_orders(session).invoiced(company_id, order_id, principal.actor_id))


@guest_order_router.post("/{order_id}/deliver", response_model=GuestOrderResponse, dependencies=_write)
async def deliver_order(
    order_id: uuid.UUID,
    body: GuestOrderDeliver,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    """Delivered, paid at the door, on the guest's tab, or paid already by its
    invoice (an empty body): the stock goes down by each line."""
    service = guest_orders(session)
    on_tab = body.payment_status == OrderPaymentStatus.ON_BOOKING
    return await _handled(
        session, service.deliver(company_id, order_id, body.payment_method, principal.actor_id, on_tab=on_tab)
    )


@guest_order_router.post("/{order_id}/paid", response_model=GuestOrderResponse, dependencies=_write)
async def order_paid(
    order_id: uuid.UUID,
    body: GuestOrderPaid,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    """The guest paid: the invoice of an order awaiting payment (it goes on its way),
    or an order delivered on the tab (it leaves what they owe)."""
    service = guest_orders(session)
    return await _handled(session, service.mark_paid(company_id, order_id, body.payment_method, principal.actor_id))


@guest_order_router.post("/{order_id}/cancel", response_model=GuestOrderResponse, dependencies=_write)
async def cancel_order(
    order_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    return await _handled(session, guest_orders(session).cancel(company_id, order_id, principal.actor_id))

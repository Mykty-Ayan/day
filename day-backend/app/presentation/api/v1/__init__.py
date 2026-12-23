from fastapi import APIRouter

from app.presentation.api.v1.agents import agent_router
from app.presentation.api.v1.ai_migration import ai_migration_router
from app.presentation.api.v1.analytics import analytics_router
from app.presentation.api.v1.assistant import assistant_router
from app.presentation.api.v1.auth import auth_router
from app.presentation.api.v1.bookings import booking_router, gantt_router, guest_router
from app.presentation.api.v1.channels import channel_router
from app.presentation.api.v1.channex import channex_router
from app.presentation.api.v1.cleaning import checklist_router, cleaning_router, rating_router
from app.presentation.api.v1.company_facts import company_fact_router
from app.presentation.api.v1.day import day_router
from app.presentation.api.v1.expenses import expense_router
from app.presentation.api.v1.guest_app import guest_app_router
from app.presentation.api.v1.guest_orders import guest_order_router
from app.presentation.api.v1.guides import public_guides_router
from app.presentation.api.v1.health import router as health_router
from app.presentation.api.v1.ical import ical_router
from app.presentation.api.v1.inventory import inventory_router
from app.presentation.api.v1.leads import blacklist_router, lead_router
from app.presentation.api.v1.link_preview import preview_router
from app.presentation.api.v1.offers import offers_router
from app.presentation.api.v1.promo import promo_router
from app.presentation.api.v1.properties import amenity_router
from app.presentation.api.v1.properties import router as properties_router
from app.presentation.api.v1.public import public_router
from app.presentation.api.v1.recent_chats import recent_chat_router
from app.presentation.api.v1.settings import settings_router
from app.presentation.api.v1.site import public_catalog_router, public_company_router, site_router
from app.presentation.api.v1.tags import tag_router
from app.presentation.api.v1.users import api_key_router, user_router
from app.presentation.api.v1.webhooks import webhook_router

api_v1_router = APIRouter(prefix="/api/v1")
api_v1_router.include_router(auth_router)
api_v1_router.include_router(health_router)
api_v1_router.include_router(properties_router)
api_v1_router.include_router(lead_router)
api_v1_router.include_router(blacklist_router)
api_v1_router.include_router(recent_chat_router)
api_v1_router.include_router(amenity_router)
api_v1_router.include_router(tag_router)
api_v1_router.include_router(booking_router)
api_v1_router.include_router(guest_router)
api_v1_router.include_router(gantt_router)
api_v1_router.include_router(cleaning_router)
api_v1_router.include_router(checklist_router)
api_v1_router.include_router(rating_router)
api_v1_router.include_router(analytics_router)
api_v1_router.include_router(ai_migration_router)
api_v1_router.include_router(settings_router)
api_v1_router.include_router(user_router)
api_v1_router.include_router(api_key_router)
api_v1_router.include_router(channel_router)
api_v1_router.include_router(channex_router)
api_v1_router.include_router(assistant_router)
api_v1_router.include_router(webhook_router)
api_v1_router.include_router(ical_router)
api_v1_router.include_router(public_router)
api_v1_router.include_router(guest_app_router)
api_v1_router.include_router(preview_router)
api_v1_router.include_router(offers_router)
api_v1_router.include_router(expense_router)
api_v1_router.include_router(inventory_router)
api_v1_router.include_router(guest_order_router)
api_v1_router.include_router(agent_router)
api_v1_router.include_router(promo_router)
api_v1_router.include_router(company_fact_router)
api_v1_router.include_router(site_router)
api_v1_router.include_router(public_company_router)
api_v1_router.include_router(public_catalog_router)
api_v1_router.include_router(public_guides_router)
api_v1_router.include_router(day_router)

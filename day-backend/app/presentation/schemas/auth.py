from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field

from app.domain.auth.value_objects import UserRole


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str
    company_name: str


class LogoutRequest(BaseModel):
    refresh_token: str


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirm(BaseModel):
    email: EmailStr
    code: str
    new_password: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class TelegramMiniAppRequest(BaseModel):
    # The raw `window.Telegram.WebApp.initData` string, signature included.
    init_data: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class LoginResponse(BaseModel):
    """Tokens, or — when the user has two-factor sign-in on — a challenge for the code."""

    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str = "bearer"
    two_factor_required: bool = False
    challenge: str | None = None


class LoginVerifyRequest(BaseModel):
    challenge: str
    code: str


class TwoFactorRequest(BaseModel):
    enabled: bool
    password: str


class UserResponse(BaseModel):
    id: uuid.UUID
    email: str
    company_id: uuid.UUID
    role: UserRole
    is_active: bool
    full_name: str = ""
    phone: str | None = None
    two_factor_enabled: bool = False
    # Day's own staff: the cabinet shows them the admin and nothing of a host's.
    is_day_staff: bool = False
    telegram_linked: bool = False
    # The Mini App's header names the company whose bookings it shows.
    company_name: str = ""


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    role: UserRole
    full_name: str = ""
    phone: str | None = None


class UserUpdate(BaseModel):
    full_name: str | None = None
    phone: str | None = None
    role: UserRole | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=8)


class ApiKeyResponse(BaseModel):
    id: uuid.UUID
    name: str
    key_hint: str
    scopes: list[str]
    created_at: datetime | None = None
    last_used_at: datetime | None = None
    revoked_at: datetime | None = None
    is_active: bool


class ApiKeyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    scopes: list[str] = Field(min_length=1)


class ApiKeyCreatedResponse(ApiKeyResponse):
    """Returned only at creation time — the one moment the secret is available."""

    key: str

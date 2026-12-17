"""Make a user a member of Day's own staff, or take it away.

    .venv/bin/python scripts/make_day_staff.py <email> [--remove]

The flag decides who may open /admin and decide what Day's catalogue shows. No endpoint sets it:
a host's owner can create users and give them roles, but never this. Sign-in with a code from the
user's own Telegram chat (two-factor) must be on, or the admin stays shut to them.
"""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.infrastructure.database import async_session  # noqa: E402
from app.infrastructure.repositories.auth import SqlUserRepository  # noqa: E402


async def main(email: str, remove: bool) -> int:
    async with async_session() as session:
        users = SqlUserRepository(session)
        user = await users.get_by_email(email.strip())
        if user is None:
            print(f"No user with the email {email}. Nothing changed.")
            return 1
        await users.set_day_staff(user.id, not remove)
        await session.commit()
    print(f"{email}: {'removed from' if remove else 'now in'} Day's staff.")
    if not remove and not user.two_factor_enabled:
        print("WARNING: two-factor sign-in is off for this user. The admin stays shut until it is on:")
        print("link the Telegram chat in the cabinet's settings, then turn two-factor on.")
    if not remove and not user.is_active:
        print("WARNING: this user is not active.")
    return 0


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--remove"]
    if len(args) != 1:
        raise SystemExit(__doc__)
    raise SystemExit(asyncio.run(main(args[0], "--remove" in sys.argv)))

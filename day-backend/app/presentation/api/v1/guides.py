"""Day's articles for guests, with no sign-in. The text is Day's own (app/content/guides.json): no company's data."""

from fastapi import APIRouter, HTTPException, Query

from app.application.property.guest_pages import GUIDES, PageLanguage, guide
from app.presentation.schemas.guide import GuideLink, GuidePage

public_guides_router = APIRouter(prefix="/public/guides", tags=["public"])


@public_guides_router.get("", response_model=list[GuideLink])
async def public_guides(lang: PageLanguage = Query(default="ru")):
    return [GuideLink(slug=page.slug, title=page.texts[lang]["title"]) for page in GUIDES]


@public_guides_router.get("/{slug}", response_model=GuidePage)
async def public_guide(slug: str, lang: PageLanguage = Query(default="ru")):
    page = guide(slug)
    if page is None:
        raise HTTPException(status_code=404, detail="Not found")
    return GuidePage(slug=page.slug, published=page.published, source=page.source, **page.texts[lang])

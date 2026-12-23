"""Day's articles for guests, /guide/<slug>."""

from datetime import date

from pydantic import BaseModel


class GuideLink(BaseModel):
    slug: str
    title: str


class GuideSection(BaseModel):
    heading: str
    text: list[str] = []
    points: list[str] = []


class GuideSource(BaseModel):
    name: str
    url: str


class GuidePage(GuideLink):
    published: date
    lead: str
    sections: list[GuideSection]
    source: GuideSource | None = None

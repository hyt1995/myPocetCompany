"""네이버 뉴스 검색 API — 최근 기사(시각·언론사 포함).

한 검색어로 최신순 최대 1000개까지만 볼 수 있어서 과거 5년치용이 아니라 '매일 쌓기'용이다.
과거 기사는 빅카인즈 파일을 가져온다(bigkinds.py).
"""
from __future__ import annotations

import html
import re
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

from .. import config
from .http import Throttle, get_json

URLS = {
    "developers": "https://openapi.naver.com/v1/search/news.json",
    "hub": "https://naverapihub.apigw.ntruss.com/search/v1/news",
}

# 언론사 도메인 → 이름 (자주 나오는 곳만. 없으면 도메인을 그대로 쓴다)
PRESS = {
    "yna.co.kr": "연합뉴스", "yonhapnewstv.co.kr": "연합뉴스TV", "newsis.com": "뉴시스", "news1.kr": "뉴스1",
    "mk.co.kr": "매일경제", "hankyung.com": "한국경제", "mt.co.kr": "머니투데이", "edaily.co.kr": "이데일리",
    "sedaily.com": "서울경제", "fnnews.com": "파이낸셜뉴스", "asiae.co.kr": "아시아경제", "heraldcorp.com": "헤럴드경제",
    "etnews.com": "전자신문", "zdnet.co.kr": "지디넷코리아", "ddaily.co.kr": "디지털데일리", "thebell.co.kr": "더벨",
    "biz.chosun.com": "조선비즈", "chosun.com": "조선일보", "joongang.co.kr": "중앙일보", "donga.com": "동아일보", "hani.co.kr": "한겨레",
    "khan.co.kr": "경향신문", "inews24.com": "아이뉴스24", "newspim.com": "뉴스핌",
    "infostockdaily.co.kr": "인포스탁데일리", "businesspost.co.kr": "비즈니스포스트", "einfomax.co.kr": "연합인포맥스",
    "sbs.co.kr": "SBS", "kbs.co.kr": "KBS", "mbc.co.kr": "MBC", "ytn.co.kr": "YTN", "mbn.co.kr": "MBN",
    "seoul.co.kr": "서울신문", "kmib.co.kr": "국민일보", "dt.co.kr": "디지털타임스", "ajunews.com": "아주경제",
    "thelec.kr": "디일렉", "hellot.net": "헬로티", "dailian.co.kr": "데일리안", "nocutnews.co.kr": "노컷뉴스",
}

_tag = re.compile(r"<[^>]+>")
_throttle = Throttle(0.15)


class NaverError(Exception):
    pass


def clean(text: str) -> str:
    return html.unescape(_tag.sub("", text or "")).strip()


def press_of(url: str) -> str:
    host = urlparse(url).netloc.lower()
    if host.startswith("www."):
        host = host[4:]
    for domain, name in PRESS.items():
        if host == domain or host.endswith("." + domain):
            return name
    return host


def to_item(raw: dict) -> dict:
    origin = raw.get("originallink") or raw.get("link") or ""
    url = origin or raw.get("link")
    dt = parsedate_to_datetime(raw["pubDate"]).astimezone(config.KST)
    return {
        "url": url,
        "source": "naver",
        "press": press_of(origin) if origin else "",
        "title": clean(raw.get("title")),
        "summary": clean(raw.get("description")),
        "published": dt.strftime("%Y%m%d%H%M"),
        "has_time": True,
    }


def search(query: str, max_items: int = 300) -> list:
    """최신순으로 최대 max_items 개(최대 1000)."""
    if not config.NAVER_CLIENT_ID or not config.NAVER_CLIENT_SECRET:
        raise NaverError("research/.env 에 NAVER_CLIENT_ID, NAVER_CLIENT_SECRET 을 넣어 주세요.")
    if config.NAVER_API == "hub":
        headers = {"X-NCP-APIGW-API-KEY-ID": config.NAVER_CLIENT_ID, "X-NCP-APIGW-API-KEY": config.NAVER_CLIENT_SECRET}
    else:
        headers = {"X-Naver-Client-Id": config.NAVER_CLIENT_ID, "X-Naver-Client-Secret": config.NAVER_CLIENT_SECRET}
    url = URLS.get(config.NAVER_API, URLS["developers"])
    out = []
    start = 1
    max_items = min(max_items, 1000)
    while start <= max_items:
        display = min(100, max_items - start + 1)
        _throttle.wait()
        data = get_json(url, params={"query": query, "display": display, "start": start, "sort": "date"}, headers=headers)
        items = data.get("items") or []
        for raw in items:
            try:
                out.append(to_item(raw))
            except (KeyError, TypeError, ValueError):
                continue
        if len(items) < display:
            break
        start += display
    return out

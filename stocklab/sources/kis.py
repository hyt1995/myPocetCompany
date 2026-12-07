"""한국투자증권 Open API — 일봉(5년), 과거 분봉(약 1년 보관).

- 토큰: POST /oauth2/tokenP (24시간 유효, 자주 발급하면 막히므로 파일에 저장해 재사용)
- 일봉: FHKST03010100, 1회 최대 100개 → 날짜를 되감으며 반복
- 과거 분봉: FHKST03010230, 1회 최대 120개 → 시각을 되감으며 반복 (하루 약 4회)
"""
from __future__ import annotations

import json
import os
import time
from datetime import datetime, timedelta

from .. import config
from .http import HttpError, Throttle, request

DAILY_PATH = "/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice"
MINUTE_PATH = "/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice"


class KisError(Exception):
    pass


class Kis:
    def __init__(self):
        if not config.KIS_APP_KEY or not config.KIS_APP_SECRET:
            raise KisError("stocklab/.env 에 KIS_APP_KEY, KIS_APP_SECRET 을 넣어 주세요.")
        self.base = config.KIS_BASE.get(config.KIS_ENV)
        if not self.base:
            raise KisError("KIS_ENV 는 real 또는 mock 이어야 해요.")
        self.throttle = Throttle(config.KIS_INTERVAL)
        self.token_path = config.DATA_DIR / f"kis_token_{config.KIS_ENV}.json"
        self._token = None

    # ---- 토큰 ----
    def token(self) -> str:
        if self._token:
            return self._token
        if self.token_path.exists():
            try:
                saved = json.loads(self.token_path.read_text())
                if saved.get("app_key") == config.KIS_APP_KEY and saved["expires_at"] > time.time() + 600:
                    self._token = saved["access_token"]
                    return self._token
            except (ValueError, KeyError):
                pass
        raw = request(
            "POST",
            self.base + "/oauth2/tokenP",
            headers={"content-type": "application/json; charset=utf-8"},
            body={"grant_type": "client_credentials", "appkey": config.KIS_APP_KEY, "appsecret": config.KIS_APP_SECRET},
        )
        data = json.loads(raw.decode("utf-8"))
        if "access_token" not in data:
            raise KisError(f"토큰 발급 실패: {data}")
        self._token = data["access_token"]
        config.DATA_DIR.mkdir(parents=True, exist_ok=True)
        self.token_path.write_text(json.dumps({
            "app_key": config.KIS_APP_KEY,
            "access_token": self._token,
            "expires_at": time.time() + int(data.get("expires_in", 86400)),
        }))
        os.chmod(self.token_path, 0o600)
        return self._token

    def _get(self, path: str, tr_id: str, params: dict) -> dict:
        for attempt in range(5):
            self.throttle.wait()
            headers = {
                "content-type": "application/json; charset=utf-8",
                "authorization": f"Bearer {self.token()}",
                "appkey": config.KIS_APP_KEY,
                "appsecret": config.KIS_APP_SECRET,
                "tr_id": tr_id,
                "custtype": "P",
            }
            try:
                data = json.loads(request("GET", self.base + path, params=params, headers=headers).decode("utf-8"))
            except HttpError as e:
                try:
                    data = json.loads(e.body)
                except ValueError:
                    if e.status >= 500 and attempt < 4:
                        time.sleep(2 * (attempt + 1))
                        continue
                    raise
            if data.get("rt_cd") == "0":
                return data
            code = data.get("msg_cd", "")
            if code == "EGW00201":  # 초당 호출 초과
                time.sleep(1.0 + attempt)
                continue
            if code in ("EGW00123", "EGW00121"):  # 토큰 만료·무효 → 다시 발급
                self._token = None
                if self.token_path.exists():
                    self.token_path.unlink()
                continue
            raise KisError(f"{tr_id} 실패: {code} {data.get('msg1', '')}")
        raise KisError(f"{tr_id} 재시도 초과")

    # ---- 일봉 ----
    def daily(self, code: str, start: str, end: str) -> list:
        """start~end (YYYYMMDD) 수정주가 일봉. 오래된 날짜부터 정렬."""
        out = {}
        cursor = end
        for _ in range(200):
            data = self._get(DAILY_PATH, "FHKST03010100", {
                "FID_COND_MRKT_DIV_CODE": "J",
                "FID_INPUT_ISCD": code,
                "FID_INPUT_DATE_1": start,
                "FID_INPUT_DATE_2": cursor,
                "FID_PERIOD_DIV_CODE": "D",
                "FID_ORG_ADJ_PRC": "0",  # 0 = 수정주가
            })
            rows = [parse_daily(r) for r in data.get("output2") or [] if r.get("stck_bsop_date")]
            rows = [r for r in rows if start <= r["date"] <= cursor]
            if not rows:
                break
            for r in rows:
                out[r["date"]] = r
            oldest = min(r["date"] for r in rows)
            if oldest <= start:
                break
            nxt = (datetime.strptime(oldest, "%Y%m%d") - timedelta(days=1)).strftime("%Y%m%d")
            if nxt >= cursor:
                break
            cursor = nxt
        return [out[d] for d in sorted(out)]

    # ---- 과거 분봉 ----
    def minutes(self, code: str, date: str) -> list:
        """date(YYYYMMDD) 하루치 1분봉. 오래된 시각부터 정렬."""
        out = {}
        hour = "153000"
        for _ in range(10):
            data = self._get(MINUTE_PATH, "FHKST03010230", {
                "FID_COND_MRKT_DIV_CODE": "J",
                "FID_INPUT_ISCD": code,
                "FID_INPUT_HOUR_1": hour,
                "FID_INPUT_DATE_1": date,
                "FID_PW_DATA_INCU_YN": "N",
                "FID_FAKE_TICK_INCU_YN": "",
            })
            rows = [parse_minute(r) for r in data.get("output2") or [] if r.get("stck_bsop_date") == date]
            rows = [r for r in rows if r["ts"][8:] <= hour[:4]]
            if not rows:
                break
            for r in rows:
                out[r["ts"]] = r
            oldest = min(r["ts"] for r in rows)
            if oldest[8:] <= "0900":
                break
            prev = datetime.strptime(oldest, "%Y%m%d%H%M") - timedelta(minutes=1)
            nxt = prev.strftime("%H%M") + "00"
            if nxt >= hour:
                break
            hour = nxt
        return [out[t] for t in sorted(out)]


def _num(x) -> float:
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def parse_daily(r: dict) -> dict:
    return {
        "date": r["stck_bsop_date"],
        "open": _num(r.get("stck_oprc")),
        "high": _num(r.get("stck_hgpr")),
        "low": _num(r.get("stck_lwpr")),
        "close": _num(r.get("stck_clpr")),
        "volume": _num(r.get("acml_vol")),
        "value": _num(r.get("acml_tr_pbmn")),
    }


def parse_minute(r: dict) -> dict:
    return {
        "ts": r["stck_bsop_date"] + (r.get("stck_cntg_hour") or "000000")[:4],
        "open": _num(r.get("stck_oprc")),
        "high": _num(r.get("stck_hgpr")),
        "low": _num(r.get("stck_lwpr")),
        "close": _num(r.get("stck_prpr")),
        "volume": _num(r.get("cntg_vol")),
    }

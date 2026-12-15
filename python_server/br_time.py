from datetime import date, datetime, timedelta, timezone

try:
    from zoneinfo import ZoneInfo

    SP_TZ = ZoneInfo("America/Sao_Paulo")
except Exception:
    SP_TZ = timezone(timedelta(hours=-3))


def now_sp() -> datetime:
    return datetime.now(SP_TZ)


def today_iso_sp() -> str:
    return now_sp().strftime("%Y-%m-%d")


def today_date_sp() -> date:
    return now_sp().date()


def today_br_sp() -> str:
    return now_sp().strftime("%d/%m/%Y")


def now_br_sp() -> str:
    return now_sp().strftime("%d/%m/%Y %H:%M:%S")


def now_stamp_sp() -> str:
    return now_sp().strftime("%Y-%m-%d_%H-%M-%S")


def relative_iso_sp(delta_days: int) -> str:
    return (today_date_sp() + timedelta(days=delta_days)).isoformat()

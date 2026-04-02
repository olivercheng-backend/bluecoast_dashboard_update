"""
3.17号版本

试一试同步情况
确认同步
import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent
MOCK_FILE = BASE_DIR / 'mock' / 'dashboard.json'  # 当前先走本地 mock，进客户厂内网后再切真实接口


class DashboardHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == '/favicon.ico':
            self.send_response(204)
            self.end_headers()
            return

        if path == '/api/dashboard':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            with open(MOCK_FILE, 'r', encoding='utf-8') as f:
                data = json.load(f)
            self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))
            return

        if path == '/':
            self.path = '/index.html'
        else:
            self.path = path
        return super().do_GET()


if __name__ == '__main__':
    host = '127.0.0.1'
    port = 8000
    print(f'Dashboard demo running at http://{host}:{port}')
    server = ThreadingHTTPServer((host, port), DashboardHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')
    finally:
        server.server_close()
"""

# 3.18号版本
import json
import re
import time
import threading
from pathlib import Path
from urllib.parse import urlparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import requests

# =========================
# 基础路径
# =========================
BASE_DIR = Path(__file__).resolve().parent
MOCK_FILE = BASE_DIR / "mock" / "dashboard.json"
CACHE_FILE = BASE_DIR / "mock" / "dashboard_cache.json"  # 运行期缓存兜底文件

CACHE_REFRESH_INTERVAL_SECONDS = 4 * 60   # 后台主动刷新间隔（秒）
CACHE_STALE_SECONDS = 5 * 60              # 超过此时长视为过期（仅用于日志提示）

cache_lock = threading.Lock()

# =========================
# 开关：演示 / 上线
# False = 走本地 mock
# True  = 走客户真实接口
# =========================
USE_REAL_API = True

# =========================
# 客户接口地址
# 实际接口：
# ?1 危险源
# ?2 气体检测
# ?3 总产量
# ?4 稀有气体
# ?5 送出量
# ?6 概况
# =========================
BASE_URL = "http://10.80.144.205:8080/Servletweb"

# 请求超时时间（秒）
REQUEST_TIMEOUT = 1.5


# =========================
# 缓存相关
# =========================
def load_cached_data():
    if not CACHE_FILE.exists():
        return None
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print("读取缓存 JSON 失败：", e)
        return None


def get_cache_age_seconds():
    """计算缓存文件的年龄（秒），文件不存在返回 None"""
    if not CACHE_FILE.exists():
        return None
    return max(0, time.time() - CACHE_FILE.stat().st_mtime)


def save_cached_data(data):
    """保存数据到缓存文件，先写临时文件再替换，保证原子性"""
    try:
        CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        temp_file = CACHE_FILE.with_suffix(".tmp")
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        temp_file.replace(CACHE_FILE)
        print(f"缓存已更新：{CACHE_FILE.name}")
        return True
    except Exception as e:
        print("保存缓存 JSON 失败：", e)
        return False


# =========================
# 读取本地 mock 数据
# =========================
def load_mock_data():
    with open(MOCK_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


# =========================
# 通用工具：从 dict 里按多个 key 取值
# =========================
def pick(obj, *keys, default=None):
    if not isinstance(obj, dict):
        return default
    for key in keys:
        if key in obj and obj[key] not in (None, ""):
            return obj[key]
    return default


# =========================
# 通用工具：数字安全转换
# "123" -> 123
# "123.45" -> 123.45
# 失败就原样返回
# =========================
def to_number(value):
    if value in (None, ""):
        return None

    if isinstance(value, (int, float)):
        if isinstance(value, float) and value.is_integer():
            return int(value)
        return value

    text = str(value).strip().replace(",", "").replace("：", ":")
    try:
        num = float(text)
        if num.is_integer():
            return int(num)
        return num
    except Exception:
        m = re.search(r"[-+]?\d+(?:\.\d+)?", text)
        if m:
            num = float(m.group(0))
            if num.is_integer():
                return int(num)
            return num
        return value


# =========================
# 通用工具：判断关键词是否命中
# =========================
def match_keywords(text, keywords):
    if text is None:
        return False
    text = str(text).strip().lower()
    return any(str(k).lower() in text for k in keywords)


# =========================
# 通用工具：剥一层常见包裹结构
# 支持：
# {"data": [...]}
# {"rows": [...]}
# {"result": [...]}
# =========================
def unwrap_payload(payload):
    current = payload

    for _ in range(5):
        if not isinstance(current, dict):
            break

        found = False
        for key in ("data", "Data", "rows", "Rows", "result", "Result", "list", "List", "items", "Items"):
            if key in current and isinstance(current[key], (list, dict)):
                current = current[key]
                found = True
                break

        if not found:
            break

    return current


# =========================
# 通用工具：把 payload 尽量转成 list
# =========================
def ensure_list(payload):
    payload = unwrap_payload(payload)

    if isinstance(payload, list):
        return payload

    if isinstance(payload, dict):
        # 如果是一个扁平 dict，比如 {"氧气": 123, "氮气": 456}
        rows = []
        for k, v in payload.items():
            if isinstance(v, (str, int, float)):
                rows.append({"name": k, "value": v})
        return rows

    return []


# =========================
# 请求单个接口 JSON
# =========================
# =========================
# JSON 容错解析：兼容中文引号、尾逗号、包裹脏字符
# =========================
def clean_nonstandard_json_text(text):
    if text is None:
        return ""

    s = str(text).strip().lstrip("\ufeff")

    # 常见中文/智能引号替换
    s = (
        s.replace("“", '"')
         .replace("”", '"')
         .replace("‘", "'")
         .replace("’", "'")
    )

    # 如果前后夹杂了非 JSON 文本，尽量截出 JSON 主体
    if s and s[0] not in "[{":
        first_obj = s.find("{")
        first_arr = s.find("[")
        starts = [i for i in (first_obj, first_arr) if i >= 0]
        if starts:
            s = s[min(starts):]

    if s:
        last_end = max(s.rfind("}"), s.rfind("]"))
        if last_end >= 0:
            s = s[: last_end + 1]

    # 去掉对象/数组结束前的尾逗号：{"a":1,} / [1,2,]
    s = re.sub(r",\s*([}\]])", r"\1", s)

    return s


def parse_json_tolerant(text):
    last_err = None

    for candidate in (text, clean_nonstandard_json_text(text)):
        if candidate is None:
            continue
        try:
            return json.loads(candidate)
        except Exception as e:
            last_err = e

    raise last_err or ValueError("JSON 解析失败")


def fetch_json(url):
    resp = requests.get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()

    # 优先直接 json
    try:
        return resp.json()
    except Exception:
        # 某些客户接口可能返回编码怪异文本
        resp.encoding = resp.apparent_encoding or "utf-8"
        return parse_json_tolerant(resp.text)


# =========================
# 请求客户接口
# =========================
def fetch_api_data():
    try:
        data = {
            "hazards": fetch_json(f"{BASE_URL}?1"),
            "gas": fetch_json(f"{BASE_URL}?2"),
            "production": fetch_json(f"{BASE_URL}?3"),
            "rare": fetch_json(f"{BASE_URL}?4"),
            "delivery": fetch_json(f"{BASE_URL}?5"),
            "summary": fetch_json(f"{BASE_URL}?6"),
        }
        return data
    except Exception as e:
        print("接口请求失败，已回退 mock：", e)
        return None


# =========================
# 把各种奇怪格式统一成：
# [
#   {"name": "...", "value": 123, "unit": "..."}
# ]
#
# 能适配：
# 1. {"name":"氧气","value":123}
# 2. {"DataName":"氧气","Datas":123}
# 3. {"label":"氧气","val":123}
# 4. ["A", "B"] 这类不太规范数据
# =========================
def normalize_name_value_list(raw, fallback_prefix="项目"):
    rows = ensure_list(raw)
    result = []

    # 如果是简单数组 [1,2,3]
    if rows and all(not isinstance(x, dict) for x in rows):
        for i, item in enumerate(rows):
            result.append({
                "name": f"{fallback_prefix}{i + 1}",
                "value": to_number(item),
                "unit": ""
            })
        return result

    for i, item in enumerate(rows):
        if isinstance(item, dict):
            name = pick(
                item,
                "DataName", "dataName",
                "HazardName", "hazardName",
                "GasName", "gasName",
                "name", "Name",
                "label", "Label",
                "title", "Title",
                "mc", "MC",
                "pointName", "PointName",
                
                default=f"{fallback_prefix}{i + 1}"
            )

            value = pick(
                item,
                "Datas", "datas",
                "DataNum", "dataNum",
                "HazardPercent", "hazardPercent",
                "GasValue", "gasValue",
                "value", "Value",
                "val", "Val",
                "num", "Num",
                "count", "Count",
                "total", "Total",
                "data", "Data",
                default=None
            )

            unit = pick(
                item,
                "unit", "Unit",
                "dw", "DW",
                "uom", "UOM",
                default=""
            )

            result.append({
                "name": str(name),
                "value": to_number(value),
                "unit": str(unit) if unit else ""
            })
        else:
            result.append({
                "name": f"{fallback_prefix}{i + 1}",
                "value": to_number(item),
                "unit": ""
            })

    return result


# =========================
# 危险源格式转换
# 输出给：
# base["shared"]["hazards"]
# =========================
def normalize_hazards(raw):
    palette = ["#ffbf39", "#ff8a3d", "#2de5a9", "#24dfff", "#a986ff", "#ff5b6e"]
    rows = normalize_name_value_list(raw, fallback_prefix="危险源")

    result = []
    for i, item in enumerate(rows):
        result.append({
            "name": item["name"],
            "value": item["value"] if item["value"] is not None else "--",
            "color": palette[i % len(palette)]
        })
    return result


# =========================
# 气体检测格式转换
# 输出给：
# base["shared"]["gasRows"]
# 结构：
# [
#   ["1", "氧气", "23.5%"],
#   ["2", "氮气", "12.3ppm"]
# ]
# =========================
def normalize_gas_rows(raw):
    rows = normalize_name_value_list(raw, fallback_prefix="检测点")
    result = []

    for i, item in enumerate(rows):
        value = item["value"]
        unit = item.get("unit", "")

        if value in (None, ""):
            value_text = "--"
        else:
            value_text = f"{value}{unit}" if unit else str(value)

        result.append([
            str(i + 1),
            item["name"],
            value_text
        ])

    return result


# =========================
# 从 summary 原始数据里找对应值
# 兼容 dict / list
# =========================
def find_summary_value(raw, keywords):
    payload = unwrap_payload(raw)

    # 1) dict 直接找 key
    if isinstance(payload, dict):
        for k, v in payload.items():
            if isinstance(v, (str, int, float)) and match_keywords(k, keywords):
                return to_number(v)

        # 如果 dict 里有固定字段，也兼容
        for fixed_key in keywords:
            if fixed_key in payload and isinstance(payload[fixed_key], (str, int, float)):
                return to_number(payload[fixed_key])

        # 再递归找一层
        for _, v in payload.items():
            if isinstance(v, dict):
                got = find_summary_value(v, keywords)
                if got is not None:
                    return got

    # 2) list 找 DataName / name
    if isinstance(payload, list):
        for item in payload:
            if not isinstance(item, dict):
                continue

            name = pick(
                item,
                "DataName", "dataName",
                "HazardName", "hazardName",
                "GasName", "gasName",
                "name", "Name",
                "label", "Label",
                "title", "Title",
                "mc", "MC",
                default=None
            )
            if match_keywords(name, keywords):
                value = pick(
                    item,
                    "Datas", "datas",
                "DataNum", "dataNum",
                "HazardPercent", "hazardPercent",
                "GasValue", "gasValue",
                    "value", "Value",
                    "val", "Val",
                    "num", "Num",
                    "count", "Count",
                    "total", "Total",
                    default=None
                )
                return to_number(value)

    return None


# =========================
# 更新厂区概况块
# 目标位置：
# base["pages"]["eco"]["centerLeft"][0]["items"]
# =========================
def apply_summary_block(block, raw):
    old_items = block.get("items", [])

    def old_value(index, default="--"):
        if index < len(old_items) and isinstance(old_items[index], dict):
            return old_items[index].get("value", default)
        return default

    run_value = find_summary_value(
        raw,
        ["run", "设备运行", "运行设备", "运转设备", "设备数量", "equipment", "device"]
    )
    oxygen_value = find_summary_value(
        raw,
        ["oxygen", "o2", "氧总产量", "氧气总产量", "氧产量"]
    )
    nitrogen_value = find_summary_value(
        raw,
        ["nitrogen", "n2", "氮总产量", "氮气总产量", "氮产量"]
    )

    block["items"] = [
        {"value": run_value if run_value is not None else old_value(0), "label": "运转设备数量"},
        {"value": oxygen_value if oxygen_value is not None else old_value(1), "label": "氧总产量"},
        {"value": nitrogen_value if nitrogen_value is not None else old_value(2), "label": "氮总产量"}
    ]


def apply_named_items(old_items, raw, fallback_prefix="项目"):
    new_rows = normalize_name_value_list(raw, fallback_prefix=fallback_prefix)

    def norm_name(s):
        if s is None:
            return ""
        return str(s).replace(" ", "").replace("（", "(").replace("）", ")").lower()

    value_map = {norm_name(item["name"]): item["value"] for item in new_rows}

    if isinstance(old_items, list) and old_items:
        updated = []
        for i, old in enumerate(old_items):
            if isinstance(old, dict):
                new_item = dict(old)
                old_name = (
                    old.get("name") or old.get("label")
                    or old.get("title") or f"{fallback_prefix}{i + 1}"
                )
                old_key = norm_name(old_name)
                matched_value = None
                if old_key in value_map:
                    matched_value = value_map[old_key]
                else:
                    for k, v in value_map.items():
                        if old_key and (old_key in k or k in old_key):
                            matched_value = v
                            break
                if matched_value is not None:
                    if "value" in new_item:
                        new_item["value"] = matched_value
                    elif "num" in new_item:
                        new_item["num"] = matched_value
                    else:
                        new_item["value"] = matched_value
                updated.append(new_item)
        if updated:
            return updated

    return [{"name": item["name"], "value": item["value"]} for item in new_rows]


def apply_values_block(block, raw, fallback_prefix="项目"):
    new_rows = normalize_name_value_list(raw, fallback_prefix=fallback_prefix)

    def norm_name(s):
        if s is None:
            return ""
        return str(s).replace(" ", "").replace("（", "(").replace("）", ")").lower()

    value_map = {norm_name(item["name"]): item["value"] for item in new_rows}
    labels = block.get("labels") or block.get("names")
    old_values = block.get("values", [])

    if isinstance(labels, list) and labels:
        values = []
        for i, label in enumerate(labels):
            label_key = norm_name(label)
            value = None
            if label_key in value_map:
                value = value_map[label_key]
            else:
                for k, v in value_map.items():
                    if label_key and (label_key in k or k in label_key):
                        value = v
                        break
            if value is None:
                value = old_values[i] if i < len(old_values) else 0
            values.append(value)
        block["values"] = values
        return

    block["values"] = [item["value"] for item in new_rows]


def merge_api_into_mock(base, api):
    try:
        if "shared" in base:
            if api.get("hazards") is not None:
                base["shared"]["hazards"] = normalize_hazards(api["hazards"])
            if api.get("gas") is not None:
                base["shared"]["gasRows"] = normalize_gas_rows(api["gas"])

        eco = base.get("pages", {}).get("eco", {})
        center_left = eco.get("centerLeft", [])

        if len(center_left) > 0 and api.get("summary") is not None:
            apply_summary_block(center_left[0], api["summary"])

        if len(center_left) > 1 and api.get("production") is not None:
            center_left[1]["items"] = apply_named_items(
                center_left[1].get("items", []),
                api["production"],
                fallback_prefix="总产量"
            )

        if len(center_left) > 2 and api.get("rare") is not None:
            center_left[2]["items"] = apply_named_items(
                center_left[2].get("items", []),
                api["rare"],
                fallback_prefix="稀有气体"
            )

        if len(center_left) > 3 and api.get("delivery") is not None:
            apply_values_block(
                center_left[3],
                api["delivery"],
                fallback_prefix="送出量"
            )

    except Exception as e:
        print("数据融合失败，已回退/保留 mock 结构：", e)

    return base


def get_dashboard_with_fallback():
    base = load_mock_data()

    if not USE_REAL_API:
        # 演示模式下：如果 mock/ 目录下已有 cache 文件，优先读取，方便离线验证缓存效果
        with cache_lock:
            cached = load_cached_data()
        if isinstance(cached, dict):
            print('演示模式：读取缓存文件展示')
            return cached
        return base

    api = fetch_api_data()
    if api:
        merged = merge_api_into_mock(base, api)
        with cache_lock:
            save_cached_data(merged)
        return merged

    with cache_lock:
        cached = load_cached_data()

    if isinstance(cached, dict):
        age = get_cache_age_seconds()
        age_str = f"{int(age // 60)} 分 {int(age % 60)} 秒前" if age is not None else "未知"
        print(f"接口不可用，返回缓存数据（更新于 {age_str}）")
        return cached

    print("接口不可用且无缓存，返回原始 mock 数据")
    return base


def refresh_cache_once():
    if not USE_REAL_API:
        return
    print("后台缓存刷新中...")
    base = load_mock_data()
    api = fetch_api_data()
    if api:
        merged = merge_api_into_mock(base, api)
        with cache_lock:
            save_cached_data(merged)
        print("后台缓存刷新完成")
    else:
        print("后台缓存刷新：接口失败，本次跳过")


def cache_refresh_loop(stop_event):
    refresh_cache_once()
    while not stop_event.wait(timeout=CACHE_REFRESH_INTERVAL_SECONDS):
        refresh_cache_once()


def build_dashboard():
    return get_dashboard_with_fallback()


class DashboardHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return

        if path == "/api/dashboard":
            data = build_dashboard()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(json.dumps(data, ensure_ascii=False).encode("utf-8"))
            return

        if path == "/":
            self.path = "/index.html"
        else:
            self.path = path
        return super().do_GET()


if __name__ == "__main__":
    host = "0.0.0.0"
    port = 8000

    print(f"服务监听地址: {host}:{port}")
    print(f"本机访问地址: http://127.0.0.1:{port}")
    print(f"本机访问地址: http://localhost:{port}")

    print(f"Dashboard demo running at http://{host}:{port}")
    print(f"USE_REAL_API = {USE_REAL_API}")
    if USE_REAL_API:
        print(f"后台缓存刷新间隔：{CACHE_REFRESH_INTERVAL_SECONDS // 60} 分钟")

    stop_event = threading.Event()
    cache_thread = threading.Thread(
        target=cache_refresh_loop,
        args=(stop_event,),
        daemon=True,
        name="CacheRefresher"
    )
    cache_thread.start()

    server = ThreadingHTTPServer((host, port), DashboardHandler)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        stop_event.set()
        server.server_close()

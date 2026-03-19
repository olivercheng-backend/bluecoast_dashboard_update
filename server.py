"""
3.17号版本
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
from pathlib import Path
from urllib.parse import urlparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import requests

# =========================
# 基础路径
# =========================
BASE_DIR = Path(__file__).resolve().parent
MOCK_FILE = BASE_DIR / "mock" / "dashboard.json"

# =========================
# 开关：演示 / 上线
# False = 走本地 mock
# True  = 走客户真实接口
# =========================
USE_REAL_API = False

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
REQUEST_TIMEOUT = 6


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

    text = str(value).strip().replace(",", "")
    try:
        num = float(text)
        if num.is_integer():
            return int(num)
        return num
    except Exception:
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
def fetch_json(url):
    resp = requests.get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()

    # 优先直接 json
    try:
        return resp.json()
    except Exception:
        # 某些客户接口可能返回编码怪异文本
        resp.encoding = resp.apparent_encoding or "utf-8"
        return json.loads(resp.text)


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
                "name", "Name",
                "label", "Label",
                "title", "Title",
                "mc", "MC",
                "pointName", "PointName",
                "gasName", "GasName",
                default=f"{fallback_prefix}{i + 1}"
            )

            value = pick(
                item,
                "Datas", "datas",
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
        {
            "value": run_value if run_value is not None else old_value(0),
            "label": "运转设备数量"
        },
        {
            "value": oxygen_value if oxygen_value is not None else old_value(1),
            "label": "氧总产量"
        },
        {
            "value": nitrogen_value if nitrogen_value is not None else old_value(2),
            "label": "氮总产量"
        }
    ]


# =========================
# 根据名字覆盖 items
# 适用于：
# 总产量 / 稀有气体
# 如果 mock 里已有 name，就按名字匹配替换 value
# 匹配不上就按原样补
# =========================
def apply_named_items(old_items, raw, fallback_prefix="项目"):
    new_rows = normalize_name_value_list(raw, fallback_prefix=fallback_prefix)

    def norm_name(s):
        if s is None:
            return ""
        return str(s).replace(" ", "").replace("（", "(").replace("）", ")").lower()

    value_map = {norm_name(item["name"]): item["value"] for item in new_rows}

    # 优先保留 mock 原结构
    if isinstance(old_items, list) and old_items:
        updated = []

        for i, old in enumerate(old_items):
            if isinstance(old, dict):
                new_item = dict(old)

                old_name = (
                    old.get("name")
                    or old.get("label")
                    or old.get("title")
                    or f"{fallback_prefix}{i + 1}"
                )
                old_key = norm_name(old_name)

                matched_value = None

                if old_key in value_map:
                    matched_value = value_map[old_key]
                else:
                    # 模糊包含匹配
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

    # 如果原结构不存在，就直接生成简单结构
    return [{"name": item["name"], "value": item["value"]} for item in new_rows]


# =========================
# 更新 values 数组
# 适用于送出量这种：
# base["pages"]["eco"]["centerLeft"][3]["values"]
#
# 若 mock 中有 labels / names，则按名称对齐
# 否则直接按接口顺序覆盖
# =========================
def apply_values_block(block, raw, fallback_prefix="项目"):
    new_rows = normalize_name_value_list(raw, fallback_prefix=fallback_prefix)

    def norm_name(s):
        if s is None:
            return ""
        return str(s).replace(" ", "").replace("（", "(").replace("）", ")").lower()

    value_map = {norm_name(item["name"]): item["value"] for item in new_rows}

    labels = block.get("labels") or block.get("names")
    old_values = block.get("values", [])

    # 1) 有 labels，就按 labels 对齐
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

    # 2) 没 labels，就按顺序直接覆盖
    block["values"] = [item["value"] for item in new_rows]


# =========================
# 构建 dashboard 数据
# =========================
def build_dashboard():
    # 每次都从 mock 读取，保证页面骨架稳定
    base = load_mock_data()

    # 演示模式：直接返回 mock
    if not USE_REAL_API:
        return base

    # 请求真实接口
    api = fetch_api_data()
    if not api:
        return base

    try:
        # shared
        if "shared" in base:
            if api.get("hazards") is not None:
                base["shared"]["hazards"] = normalize_hazards(api["hazards"])

            if api.get("gas") is not None:
                base["shared"]["gasRows"] = normalize_gas_rows(api["gas"])

        # eco 页面
        eco = base.get("pages", {}).get("eco", {})
        center_left = eco.get("centerLeft", [])

        # 0. 厂区概况
        if len(center_left) > 0 and api.get("summary") is not None:
            apply_summary_block(center_left[0], api["summary"])

        # 1. 今日生产 / 总产量
        if len(center_left) > 1 and api.get("production") is not None:
            center_left[1]["items"] = apply_named_items(
                center_left[1].get("items", []),
                api["production"],
                fallback_prefix="总产量"
            )

        # 2. 稀有气体
        if len(center_left) > 2 and api.get("rare") is not None:
            center_left[2]["items"] = apply_named_items(
                center_left[2].get("items", []),
                api["rare"],
                fallback_prefix="稀有气体"
            )

        # 3. 送出量
        if len(center_left) > 3 and api.get("delivery") is not None:
            apply_values_block(
                center_left[3],
                api["delivery"],
                fallback_prefix="送出量"
            )

    except Exception as e:
        print("数据融合失败，已回退/保留 mock 结构：", e)

    return base


# =========================
# HTTP 处理器
# =========================
class DashboardHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        # 指定静态文件根目录
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    # 统一加禁缓存头，避免前端总读旧数据
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        # 浏览器默认会请求 favicon，直接空返回
        if path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return

        # 接口：返回 dashboard 数据
        if path == "/api/dashboard":
            data = build_dashboard()

            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()

            self.wfile.write(
                json.dumps(data, ensure_ascii=False).encode("utf-8")
            )
            return

        # 根路径默认打开 index.html
        if path == "/":
            self.path = "/index.html"
        else:
            self.path = path

        return super().do_GET()


# =========================
# 启动服务
# =========================
if __name__ == "__main__":
    host = "127.0.0.1"
    port = 8000

    print(f"Dashboard demo running at http://{host}:{port}")
    print(f"USE_REAL_API = {USE_REAL_API}")

    server = ThreadingHTTPServer((host, port), DashboardHandler)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
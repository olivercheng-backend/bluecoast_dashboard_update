# test_cache_fallback.py
# 缓存兜底功能独立测试脚本
# 无需 pytest，直接 python test_cache_fallback.py 或在 PyCharm 右键运行即可
#
# 测试策略：
#   - import server 后通过直接赋值模块变量的方式做 monkeypatch
#   - 使用 tempfile.TemporaryDirectory 隔离缓存文件，测试完自动清理
#   - 不修改 server.py 任何代码

import json
import importlib
import tempfile
from pathlib import Path

# =====================================================================
# 导入被测模块
# =====================================================================
import server

# =====================================================================
# 测试工具
# =====================================================================
PASS = "[PASS]"
FAIL = "[FAIL]"

_results = []   # 收集所有断言结果，最后汇总打印
A_DEVICE_COUNT = 2234
A_OXYGEN = 153
A_NITROGEN = 1256

B_DEVICE_COUNT = 215530
B_OXYGEN = 2552
B_NITROGEN = 655666

def report(ok: bool, label: str, detail: str = ""):
    """打印单条断言结果，并记录到 _results"""
    tag = PASS if ok else FAIL
    msg = f"{tag} {label}"
    if detail:
        msg += f"  →  {detail}"
    print(msg)
    _results.append((ok, label))


# =====================================================================
# 构造测试用 API 数据
# A：氧总产量=A_OXYGEN，氮总产量=A_NITROGEN
# B：氧总产量=B_OXYGEN，氮总产量=B_NITROGEN
# 结构与 server.merge_api_into_mock 期待的 summary payload 一致
# =====================================================================
def make_api_data_A():
    """模拟 API 返回数据 A（氧=A_OXYGEN，氮=A_NITROGEN）"""
    return {
        "hazards": [],
        "gas": [],
        "production": [],
        "rare": [],
        "delivery": [],
        "summary": [
            {"DataName": "运转设备数量", "Datas": A_DEVICE_COUNT},
            {"DataName": "氧总产量",     "Datas": A_OXYGEN},
            {"DataName": "氮总产量",     "Datas": A_NITROGEN},
        ]
    }


def make_api_data_B():
    """模拟 API 返回数据 B（氧=B_OXYGEN，氮=B_NITROGEN）"""
    return {
        "hazards": [],
        "gas": [],
        "production": [],
        "rare": [],
        "delivery": [],
        "summary": [
            {"DataName": "运转设备数量", "Datas": B_DEVICE_COUNT},
            {"DataName": "氧总产量",     "Datas": B_OXYGEN},
            {"DataName": "氮总产量",     "Datas": B_NITROGEN},
        ]
    }


# =====================================================================
# 从 dashboard dict 中提取关键字段
# 位置：pages.eco.centerLeft[0].items
# =====================================================================
def get_summary_items(dashboard: dict):
    try:
        return dashboard["pages"]["eco"]["centerLeft"][0]["items"]
    except (KeyError, IndexError, TypeError):
        return None


def get_oxygen_value(dashboard: dict):
    """提取氧总产量数值，找不到返回 None"""
    items = get_summary_items(dashboard)
    if not items:
        return None
    for item in items:
        if "氧" in str(item.get("label", "")):
            return item.get("value")
    return None


def get_nitrogen_value(dashboard: dict):
    """提取氮总产量数值，找不到返回 None"""
    items = get_summary_items(dashboard)
    if not items:
        return None
    for item in items:
        if "氮" in str(item.get("label", "")):
            return item.get("value")
    return None


# =====================================================================
# 主测试入口
# =====================================================================
def run_all_tests():
    print("=" * 60)
    print("缓存兜底功能测试 —— test_cache_fallback.py")
    print("=" * 60)
    print()

    # 创建临时目录，测试结束后自动清理
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_cache = Path(tmpdir) / "dashboard_cache.json"

        # ------------------------------------------------------------------
        # 公共 setup：
        #   - 打开真实 API 开关
        #   - 把 CACHE_FILE 重定向到临时目录（隔离，不污染真实缓存）
        #   - MOCK_FILE 保持不变，继续读原始 mock
        # ------------------------------------------------------------------
        server.USE_REAL_API = True
        server.CACHE_FILE = tmp_cache

        # 前置检查：确保 mock 文件存在，否则后续测试无意义
        if not server.MOCK_FILE.exists():
            print(f"{FAIL} 前置检查：mock 文件不存在 → {server.MOCK_FILE}")
            return

        mock_data   = server.load_mock_data()
        mock_oxygen = get_oxygen_value(mock_data)
        print(f"[INFO] mock 中氧总产量基准值 = {mock_oxygen}（用于与 A/B 数据区分）")
        print()

        # ==================================================================
        # 场景 1：首次成功拉到真实 API —— 数据被 merge 并写入 cache
        # ==================================================================
        print("--- 场景1：首次成功拉到真实 API ---")
        tmp_cache.unlink(missing_ok=True)               # 确保 cache 不存在

        server.fetch_api_data = lambda: make_api_data_A()   # monkeypatch：返回 A
        result1 = server.get_dashboard_with_fallback()

        oxy1         = get_oxygen_value(result1)
        cache_exists = tmp_cache.exists()

        # 断言1-1：返回值包含 A 的氧值（A_OXYGEN），而不是 mock 原值
        report(
            oxy1 == A_OXYGEN,
            f"场景1：返回结果包含 API 数据 A（氧={A_OXYGEN}）",
            f"实际氧值={oxy1}"
        )
        # 断言1-2：cache 文件已被创建
        report(
            cache_exists,
            "场景1：cache 文件已生成",
            "mock/dashboard_cache.json（临时隔离目录中）"
        )
        # 断言1-3：cache 文件内容也包含 A 的氧值
        if cache_exists:
            with open(tmp_cache, "r", encoding="utf-8") as f:
                saved = json.load(f)
            saved_oxy = get_oxygen_value(saved)
            report(
                saved_oxy == A_OXYGEN,
                f"场景1：cache 文件内容包含 A 的氧值（{A_OXYGEN}）",
                f"cache 中氧值={saved_oxy}"
            )
        print()

        # ==================================================================
        # 场景 2：接口失败时优先读取 cache
        # ==================================================================
        print("--- 场景2：接口失败时回退到 cache ---")
        # 此时 cache 里已有场景1写入的 A 数据

        server.fetch_api_data = lambda: None            # monkeypatch：接口失败
        result2 = server.get_dashboard_with_fallback()

        oxy2 = get_oxygen_value(result2)
        report(
            oxy2 == A_OXYGEN,
            f"场景2：接口失败仍返回 cache 中的 A 数据（氧={A_OXYGEN}）",
            f"实际氧值={oxy2}"
        )
        print()

        # ==================================================================
        # 场景 3：cache 不存在时回退到 mock
        # ==================================================================
        print("--- 场景3：无 cache 时回退到 mock ---")
        tmp_cache.unlink(missing_ok=True)               # 删除 cache

        server.fetch_api_data = lambda: None            # monkeypatch：接口失败
        result3 = server.get_dashboard_with_fallback()

        oxy3 = get_oxygen_value(result3)
        report(
            oxy3 == mock_oxygen,
            f"场景3：无 cache 时返回 mock 数据（氧={mock_oxygen}）",
            f"实际氧值={oxy3}"
        )
        print()

        # ==================================================================
        # 场景 4：cache 被新数据 B 覆盖更新
        # ==================================================================
        print("--- 场景4：cache 被新数据 B 覆盖 ---")

        # 先写入 A 到 cache
        server.fetch_api_data = lambda: make_api_data_A()
        server.get_dashboard_with_fallback()

        oxy_before = get_oxygen_value(server.load_cached_data())
        report(
            oxy_before == A_OXYGEN,
            f"场景4（准备）：cache 中先写入 A（氧={A_OXYGEN}）",
            f"cache 中氧值={oxy_before}"
        )

        # 再用 B 刷新
        server.fetch_api_data = lambda: make_api_data_B()
        result4 = server.get_dashboard_with_fallback()

        oxy4_result = get_oxygen_value(result4)
        oxy4_cache  = get_oxygen_value(server.load_cached_data())

        report(
            oxy4_result == B_OXYGEN,
            f"场景4：返回结果已更新为 B（氧={B_OXYGEN}）",
            f"实际氧值={oxy4_result}"
        )
        report(
            oxy4_cache == B_OXYGEN,
            f"场景4：cache 文件已更新为 B（氧={B_OXYGEN}）",
            f"cache 中氧值={oxy4_cache}"
        )
        print()

        # ==================================================================
        # 场景 5：cache 文件损坏时回退到 mock，不抛异常
        # ==================================================================
        print("--- 场景5：cache 文件损坏时回退到 mock ---")

        # 手动写入非法 JSON，模拟文件损坏
        with open(tmp_cache, "w", encoding="utf-8") as f:
            f.write("{这不是合法 JSON !!!")

        server.fetch_api_data = lambda: None            # 接口也失败
        try:
            result5 = server.get_dashboard_with_fallback()
            oxy5 = get_oxygen_value(result5)
            report(
                oxy5 == mock_oxygen,
                f"场景5：cache 损坏时回退 mock（氧={mock_oxygen}），未抛异常",
                f"实际氧值={oxy5}"
            )
        except Exception as e:
            report(False, "场景5：cache 损坏时意外抛出了异常（不符合预期）", str(e))
        print()

        # ==================================================================
        # 场景 6：模拟服务重启 —— 磁盘 cache 仍能被读取
        # ==================================================================
        print("--- 场景6：模拟重启后仍能读到 cache ---")

        # 重启前：先写入 A 到 cache（模拟上次运行时的最后一次成功刷新）
        tmp_cache.unlink(missing_ok=True)
        server.USE_REAL_API = True
        server.CACHE_FILE   = tmp_cache
        server.fetch_api_data = lambda: make_api_data_A()
        server.get_dashboard_with_fallback()

        saved_oxy_before = get_oxygen_value(server.load_cached_data())
        report(
            saved_oxy_before == A_OXYGEN,
            f"场景6（准备）：重启前 cache 中已有 A（氧={A_OXYGEN}）",
            f"cache 中氧值={saved_oxy_before}"
        )

        # 使用 importlib.reload 模拟进程重启（模块级变量被重置为默认值）
        importlib.reload(server)

        # reload 后重新 patch（模块默认值 USE_REAL_API=False，CACHE_FILE 指向原路径）
        server.USE_REAL_API   = True
        server.CACHE_FILE     = tmp_cache           # 指向同一个磁盘 cache 文件
        server.fetch_api_data = lambda: None        # 接口失败，逼它去读磁盘 cache

        result6 = server.get_dashboard_with_fallback()
        oxy6 = get_oxygen_value(result6)

        report(
            oxy6 == A_OXYGEN,
            f"场景6：重启后读到磁盘 cache 返回 A（氧={A_OXYGEN}）",
            f"实际氧值={oxy6}"
        )
        print()

    # =====================================================================
    # 测试完成后：把测试数据 A 写入真实 mock/dashboard_cache.json
    # 这样直接启动 server.py 打开大屏就能看到缓存效果
    # =====================================================================
    import importlib as _il
    import server as _sv
    _il.reload(_sv)                          # 还原模块到真实默认状态
    real_cache = _sv.CACHE_FILE              # 即 mock/dashboard_cache.json
    _base = _sv.load_mock_data()
    _merged_A = _sv.merge_api_into_mock(_base, make_api_data_A())

    # 同步更新 rightPanels[0]（设备运载情况表格），与 centerLeft[0].items 保持一致
    try:
        _right_panel = _merged_A["pages"]["eco"]["rightPanels"][0]
        if _right_panel.get("title") == "设备运载情况":
            _right_panel["rows"] = [
                ["1", "运转设备数量", str(A_DEVICE_COUNT)],
                ["2", "氧总产量",     str(A_OXYGEN)],
                ["3", "氮总产量",     str(A_NITROGEN)],
            ]
    except (KeyError, IndexError):
        pass
    real_cache.parent.mkdir(parents=True, exist_ok=True)
    with open(real_cache, "w", encoding="utf-8") as _f:
        import json as _json
        _json.dump(_merged_A, _f, ensure_ascii=False, indent=2)
    print(f"[INFO] 已将测试数据 A 写入真实缓存：{real_cache}")
    print(f"[INFO] 现在可以直接运行 server.py，打开大屏即可看到缓存效果（氧总产量={A_OXYGEN}）")
    print()

    # =====================================================================
    # 汇总输出
    # =====================================================================
    print("=" * 60)
    total  = len(_results)
    passed = sum(1 for ok, _ in _results if ok)
    failed = total - passed
    print(f"测试完成：共 {total} 项  |  通过 {passed} 项  |  失败 {failed} 项")
    if failed:
        print("\n未通过的项目：")
        for ok, label in _results:
            if not ok:
                print(f"  {FAIL} {label}")
    print("=" * 60)


# =====================================================================
# 脚本入口 —— 支持直接 python 运行 / PyCharm 右键运行
# =====================================================================
if __name__ == "__main__":
    run_all_tests()

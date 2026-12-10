import importlib.machinery
import importlib.util
import tempfile
import unittest
from pathlib import Path

PREP_PATH = Path(__file__).resolve().parent.parent / "bin" / "smooth-startup-prep"


def load_prep_module():
    loader = importlib.machinery.SourceFileLoader("smooth_startup_prep", str(PREP_PATH))
    spec = importlib.util.spec_from_loader("smooth_startup_prep", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


prep = load_prep_module()


class TestSmoothStartupPrep(unittest.TestCase):
    def test_gvariant_strv_roundtrip(self):
        self.assertEqual(prep.parse_gsettings_strv("@as []"), [])
        self.assertEqual(prep.parse_gsettings_strv("[]"), [])
        self.assertEqual(prep.parse_gsettings_strv("['a@b', 'c@d']"), ["a@b", "c@d"])
        self.assertEqual(prep.format_gsettings_strv([]), "@as []")
        self.assertEqual(prep.format_gsettings_strv(["a", "b"]), "['a', 'b']")

    def test_failsafe_when_self_disabled_or_missing(self):
        cfg = {
            **prep.default_config(),
            "deferred_extensions": [{"uuid": "widgets@distro.com", "paused": False}],
        }
        enabled = ["dash-to-dock@micxgx.gmail.com", "widgets@distro.com"]
        new_e, _, changed = prep.compute_staged_update(
            enabled, cfg, extension_installed=True, user_extensions_disabled=False
        )
        self.assertEqual(new_e, enabled)
        self.assertFalse(changed)

        enabled2 = ["smooth-startup@local", "widgets@distro.com"]
        new_e2, _, _ = prep.compute_staged_update(
            enabled2, cfg, extension_installed=False, user_extensions_disabled=False
        )
        self.assertEqual(new_e2, enabled2)

        new_e3, _, _ = prep.compute_staged_update(
            enabled2, cfg, extension_installed=True, user_extensions_disabled=True
        )
        self.assertEqual(new_e3, enabled2)

    def test_initial_reconcile_and_subsequent_strip(self):
        cfg = {
            **prep.default_config(),
            "deferred_extensions": [
                {"uuid": "widgets@distro.com", "paused": False},
                {"uuid": "unused@example.com", "paused": False},
            ],
        }
        enabled = ["smooth-startup@local", "dash-to-dock@micxgx.gmail.com", "widgets@distro.com"]
        new_e, updated_cfg, changed = prep.compute_staged_update(
            enabled, cfg, extension_installed=True, user_extensions_disabled=False
        )
        self.assertTrue(changed)
        self.assertTrue(updated_cfg["reconciled"])
        self.assertEqual(new_e, ["smooth-startup@local", "dash-to-dock@micxgx.gmail.com"])
        paused = {item["uuid"]: item["paused"] for item in updated_cfg["deferred_extensions"]}
        self.assertFalse(paused["widgets@distro.com"])
        self.assertTrue(paused["unused@example.com"])

        # Subsequent boot should strip active deferred entries without flipping reconciled
        new_e2, _, changed2 = prep.compute_staged_update(
            enabled, updated_cfg, extension_installed=True, user_extensions_disabled=False
        )
        self.assertFalse(changed2)
        self.assertEqual(new_e2, ["smooth-startup@local", "dash-to-dock@micxgx.gmail.com"])

    def test_restore_skips_paused_and_duplicates(self):
        cfg = {
            **prep.default_config(),
            "deferred_extensions": [
                {"uuid": "widgets@distro.com", "paused": False},
                {"uuid": "paused@example.com", "paused": True},
                {"uuid": "already@example.com", "paused": False},
            ],
        }
        enabled = ["smooth-startup@local", "already@example.com"]
        restored = prep.compute_restored_list(enabled, cfg)
        self.assertEqual(restored, ["smooth-startup@local", "already@example.com", "widgets@distro.com"])

    def test_config_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "smooth-startup.json"
            cfg = prep.load_config(p)
            self.assertTrue(p.exists())
            self.assertEqual(cfg["deferred_extensions"], [])
            cfg["reconciled"] = True
            cfg["deferred_extensions"] = [{"uuid": "x@y", "tier": "slow", "paused": False}]
            prep.save_config(p, cfg)
            reloaded = prep.load_config(p)
            self.assertTrue(reloaded["reconciled"])
            self.assertEqual(
                reloaded["deferred_extensions"],
                [{"uuid": "x@y", "tier": "slow", "paused": False}],
            )


if __name__ == "__main__":
    unittest.main()

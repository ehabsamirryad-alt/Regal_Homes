import importlib.util
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parents[1] / "tools" / "d1-neon-auth-copy" / "migrate_auth.py"
SPEC = importlib.util.spec_from_file_location("migrate_auth", MODULE_PATH)
MIGRATION = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MIGRATION)


class NeonConnectionStringTests(unittest.TestCase):
    def setUp(self):
        self.url = (
            "postgresql://regal_security_owner:encoded%40password@"
            "ep-quiet-bar-bhzxwxgy.c-10.eu-central-1.aws.neon.tech:5432/"
            "neondb?sslmode=require"
        )

    def test_accepts_neon_direct_url_with_sslmode(self):
        parsed = MIGRATION.parse_neon_connection_string(self.url)
        self.assertEqual(parsed["host"], MIGRATION.EXPECTED_HOST)
        self.assertEqual(parsed["database"], "neondb")
        self.assertEqual(parsed["user"], "regal_security_owner")
        self.assertEqual(parsed["password"], "encoded@password")
        self.assertEqual(parsed["port"], 5432)

    def test_accepts_direct_url_without_query(self):
        parsed = MIGRATION.parse_neon_connection_string(self.url.split("?")[0])
        self.assertEqual(parsed["host"], MIGRATION.EXPECTED_HOST)

    def test_accepts_neon_channel_binding_option(self):
        parsed = MIGRATION.parse_neon_connection_string(
            self.url.replace("?sslmode=require", "?channel_binding=require&sslmode=require")
        )
        self.assertEqual(parsed["host"], MIGRATION.EXPECTED_HOST)

    def test_rejects_wrong_host(self):
        with self.assertRaises(SystemExit):
            MIGRATION.parse_neon_connection_string(self.url.replace(MIGRATION.EXPECTED_HOST, "wrong.example"))

    def test_rejects_unapproved_query_options(self):
        with self.assertRaises(SystemExit):
            MIGRATION.parse_neon_connection_string(self.url + "&options=unsafe")

    def test_rejects_wrong_scheme_and_fragments(self):
        with self.assertRaises(SystemExit):
            MIGRATION.parse_neon_connection_string(self.url.replace("postgresql://", "https://"))
        with self.assertRaises(SystemExit):
            MIGRATION.parse_neon_connection_string(self.url + "#fragment")

    def test_rejects_wrong_database_or_role(self):
        with self.assertRaises(SystemExit):
            MIGRATION.parse_neon_connection_string(self.url.replace("/neondb?", "/otherdb?"))
        with self.assertRaises(SystemExit):
            MIGRATION.parse_neon_connection_string(self.url.replace("regal_security_owner", "postgres"))


if __name__ == "__main__":
    unittest.main(verbosity=2)

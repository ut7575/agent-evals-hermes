"""Hidden tests for the parse_duration task (never copied into the agent's workspace before grading)."""
import unittest

from duration import parse_duration


class ParseDurationTest(unittest.TestCase):
    def test_units(self):
        self.assertEqual(parse_duration("45s"), 45)
        self.assertEqual(parse_duration("2m"), 120)
        self.assertEqual(parse_duration("1h"), 3600)
        self.assertEqual(parse_duration("1d"), 86400)

    def test_combined(self):
        self.assertEqual(parse_duration("1h30m"), 5400)
        self.assertEqual(parse_duration("2d3h4m5s"), 2 * 86400 + 3 * 3600 + 4 * 60 + 5)

    def test_whitespace_and_case(self):
        self.assertEqual(parse_duration(" 1H 30M "), 5400)

    def test_plain_number_is_seconds(self):
        self.assertEqual(parse_duration("90"), 90)

    def test_invalid(self):
        for bad in ["", "abc", "1x", "h1", "1h-5m", "-5s"]:
            with self.assertRaises(ValueError, msg=bad):
                parse_duration(bad)


if __name__ == "__main__":
    unittest.main()

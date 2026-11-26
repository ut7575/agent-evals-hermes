import unittest

from textutils import initials, slugify


class SlugifyTest(unittest.TestCase):
    def test_basic(self):
        self.assertEqual(slugify("Hello World"), "hello-world")

    def test_collapses_separators(self):
        self.assertEqual(slugify("Fragile -- Handle   with care!!"), "fragile-handle-with-care")

    def test_accents_are_dropped_not_hyphenated(self):
        self.assertEqual(slugify("Café Déjà Vu"), "caf-d-j-vu")

    def test_truncates_on_word_boundary(self):
        self.assertEqual(slugify("international express overnight delivery", max_length=24), "international-express")

    def test_no_trailing_hyphen_after_truncation(self):
        self.assertFalse(slugify("aaaa bbbb cccc", max_length=10).endswith("-"))


class InitialsTest(unittest.TestCase):
    def test_extra_spaces(self):
        self.assertEqual(initials("  ada   lovelace  byron "), "ALB")


if __name__ == "__main__":
    unittest.main()

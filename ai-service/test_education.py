import unittest
import spacy
from matcher import education


class EducationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.nlp = spacy.blank('en')

    def test_academic_heading_and_abbreviation(self):
        result = education(self.nlp, 'ACADEMIC DETAILS\nB.Tech in Computer Science\nProjects\nAPI development', ['Bachelor of Technology'])
        self.assertEqual(result['score'], 100)

    def test_no_heading_and_reverse_alias(self):
        self.assertEqual(education(self.nlp, 'Bachelor of Computer Applications', ['BCA'])['score'], 100)

    def test_alternatives_and_spaced_engineering(self):
        self.assertEqual(education(self.nlp, 'Educational Qualifications\nB. E. in Mechanical Engineering', ['MCA', 'Bachelor of Engineering'])['score'], 100)

    def test_different_degree_is_not_match(self):
        self.assertEqual(education(self.nlp, 'Education\nBachelor of Science', ['Master of Science'])['score'], 0)

    def test_unknown_is_not_fabricated(self):
        self.assertIsNone(education(self.nlp, 'Skills\nPython', ['BCA'])['score'])
        self.assertEqual(education(self.nlp, 'Education\nBCA', [])['status'], 'Not Configured')

    def test_slash_alternatives_and_subject_alias(self):
        self.assertEqual(education(self.nlp, 'Academic Background\nBachelor of Technology', ['B.Tech / M.Tech'])['score'], 100)
        self.assertEqual(education(self.nlp, 'Education\nB.Sc Computer Science', ['Bsc cs/cs'])['score'], 100)
        self.assertEqual(education(self.nlp, 'Education\nBachelor of Computer Science', ['Bsc cs/cs'])['score'], 100)
        self.assertEqual(education(self.nlp, 'Education\nMaster of Science in Computer Science', ['Bsc cs/cs'])['score'], 0)


if __name__ == '__main__':
    unittest.main()

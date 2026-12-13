import unittest
import numpy as np
from train import demo_data, evaluate, fit, profile, parse_time

class TrainingTests(unittest.TestCase):
    def setUp(self):
        self.events = sorted(demo_data()['events'], key=lambda e: parse_time(e['at']))

    def test_fit(self):
        items, vectors, _ = fit(self.events, 16)
        self.assertEqual(len(items), 32)
        self.assertTrue(np.allclose(np.linalg.norm(vectors, axis=1), 1))

    def test_temporal_evaluation(self):
        report = evaluate(self.events, 16)
        self.assertEqual(report['trainEvents'], 240)
        self.assertEqual(report['testEvents'], 60)
        self.assertEqual(report['evaluatedUsers'], 60)
        self.assertTrue(0 <= report['metrics']['svd']['ndcg'] <= 1)

    def test_unfavorite(self):
        self.assertFalse(profile([{'user': 1, 'hotel': 'a', 'type': 'FAVORITE'}, {'user': 1, 'hotel': 'a', 'type': 'UNFAVORITE'}]))

    def test_insufficient(self):
        with self.assertRaises(ValueError):
            fit([], 16)

if __name__ == '__main__':
    unittest.main()

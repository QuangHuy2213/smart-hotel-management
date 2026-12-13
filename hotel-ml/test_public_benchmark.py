import unittest
from datetime import date
import numpy as np
from public_benchmark import Fold, latest, split

def row(day,u,h,r=9,source='booking'):
    return (date(2020,1,day),u,h,r,source)

class TestPublic(unittest.TestCase):
    def test_split_date_ties(self):
        rows=[row(i,'u','h') for i in range(1,11)]+[row(7,'v','h')]
        a,b,c,_,_=split(sorted(rows))
        self.assertLess(max(r[0] for r in a),min(r[0] for r in b))
        self.assertLess(max(r[0] for r in b),min(r[0] for r in c))
        self.assertEqual(len(a)+len(b)+len(c),len(rows))
    def test_latest_same_day(self):
        self.assertEqual(latest([row(1,'u','h',10),row(2,'u','h',6),row(2,'u','h',8,'ivivu')])[('u','h')],7)
    def test_exclusion_and_metrics(self):
        hotels={h:'A' for h in 'abcdefg'}
        past=[row(1,'u','a'),row(1,'u','b',3)]+[row(1,'v',h) for h in 'bcdef']
        future=[row(2,'u','a'),row(2,'u','b'),row(2,'u','c'),row(2,'u','g'),row(2,'w','c')]
        f=Fold(past,future,hotels)
        self.assertEqual(f.excluded,{'seenPairs':2,'coldItemPairs':1,'coldUserPairs':1})
        self.assertEqual(f.summary()['evaluatedUsers'],1)
        self.assertFalse(f.mask[0,f.items.index('b')])
        s=np.zeros(f.mask.shape); s[0,f.items.index('c')]=1
        m=f.evaluate(s)
        self.assertAlmostEqual(m['precision'],.2);self.assertEqual(m['recall'],1);self.assertEqual(m['ndcg'],1)
    def test_future_data_not_in_fit(self):
        hotels={h:'A' for h in 'abcd'}
        p=[row(1,'u','a'),row(1,'v','b'),row(1,'v','c')]
        f=Fold(p,[row(2,'u','d')],hotels)
        self.assertNotIn('d',f.items);self.assertEqual(f.summary()['evaluatedUsers'],0)

if __name__=='__main__': unittest.main()

"""Offline smoke tests: python tools/test_vietnam_import_pipeline.py"""
import csv
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from collect_vietnam_hotels import CITIES, normalize_region, prepare, merge_reviews


class PipelineTests(unittest.TestCase):
    def test_quotas_add_to_120(self):
        self.assertEqual(sum(x['quota'] for x in CITIES.values()),120)
        self.assertEqual(len(CITIES),8)

    def test_same_hotel_nearby_is_deduped(self):
        entries={'elements':[
            {'id':1,'type':'node','lat':11.942,'lon':108.434,'tags':{'tourism':'hotel','name':'Khách Sạn Mẫu'}},
            {'id':2,'type':'way','center':{'lat':11.9423,'lon':108.4342},'tags':{'tourism':'hotel','name':'Khach San Mau'}},
            {'id':3,'type':'node','lat':11.955,'lon':108.460,'tags':{'tourism':'hotel','name':'Hotel Khác'}},
        ]}
        got=normalize_region('dalat',entries)
        self.assertEqual(len(got),2)
        self.assertTrue(all(x['suggested_hotel_status']=='DRAFT' for x in got))
        self.assertTrue(all(not x['image_url_verified'] for x in got))

    def test_only_existing_cache_and_no_invented_cities(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            (root/'cache').mkdir()
            (root/'cache'/'hcm.json').write_text(json.dumps({'elements':[{
                'type':'node','id':30,'lat':10.8,'lon':106.7,
                'tags':{'tourism':'hotel','name':'Hotel A'}
            }]}),encoding='utf8')
            prepare(SimpleNamespace(cache=root/'cache',out=root/'prepared'))
            report=json.loads((root/'prepared'/'VOYNESTA_COVERAGE_REPORT.json').read_text())
            self.assertEqual(report['summary']['selected'],1)
            self.assertEqual(report['summary']['remaining'],119)
            self.assertIn('hanoi',report['summary']['missing_region_keys'])
            row=json.loads((root/'prepared'/'VOYNESTA_VIETNAM_STAGING.json').read_text())['records'][0]
            self.assertEqual(row['staff_key'],'A')
            self.assertEqual(row['location_review'],'CHUA_XAC_MINH')

    def test_csv_cannot_change_staff_key(self):
        with tempfile.TemporaryDirectory() as d:
            d=Path(d)
            payload={'data_type':'VOYNESTA_VIETNAM_STAGING_NOT_VERIFIED','records':[
                {'osm_key':'node/1','city_key':'hcm','staff_key':'A'}]}
            (d/'staging.json').write_text(json.dumps(payload),encoding='utf8')
            with (d/'review.csv').open('w',newline='',encoding='utf8') as f:
                wr=csv.DictWriter(f,fieldnames=['osm_key','city_key','staff_key']);wr.writeheader()
                wr.writerow({'osm_key':'node/1','city_key':'hcm','staff_key':'B'})
            with self.assertRaises(ValueError):
                merge_reviews(SimpleNamespace(input=d/'staging.json',review_csv=d/'review.csv',output=d/'ready.json'))


if __name__=='__main__':unittest.main(verbosity=2)

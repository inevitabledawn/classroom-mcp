import importlib.util
from pathlib import Path
import unittest
spec = importlib.util.spec_from_file_location('memory_report', Path(__file__).with_name('memory-report.py'))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class MemoryTests(unittest.TestCase):
    def test_thresholds_and_unknown(self):
        for used, expected in [('84','normal'),('85','warning'),('95','critical'),('[not set]','unknown')]:
            self.assertEqual(m.report({'MemoryCurrent':used,'MemoryMax':'100'}, {}, 'now')['pressure'], expected)
        self.assertIsNone(m.report({'MemoryCurrent':'50','MemoryMax':'infinity'}, {}, 'now')['percent'])
    def test_restart_preserves_historical_oom_without_claiming_current_pressure(self):
        value=m.report({'ActiveState':'failed','Result':'exit-code','MemoryCurrent':'[not set]','MemoryMax':'100'}, {'lastOomAt':'earlier'}, 'now')
        self.assertEqual(value['lastOomAt'],'earlier')
        self.assertEqual(value['pressure'],'unknown')
        self.assertEqual(value['result'],'exit-code')

if __name__ == '__main__': unittest.main()

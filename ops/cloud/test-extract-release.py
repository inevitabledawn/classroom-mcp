import importlib.util
import io
from pathlib import Path
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('extractor', Path(__file__).with_name('extract-release.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ExtractTests(unittest.TestCase):
    def run_archive(self, name, kind=tarfile.REGTYPE):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            archive = root / 'release.tar'
            with tarfile.open(archive, 'w') as tar:
                item = tarfile.TarInfo(name)
                item.type = kind
                item.linkname = '/etc/passwd' if kind == tarfile.SYMTYPE else ''
                item.mode = 0o4777
                item.size = 1 if kind == tarfile.REGTYPE else 0
                tar.addfile(item, io.BytesIO(b'x') if item.size else None)
            output = root / 'out'
            output.mkdir()
            module.extract(archive, output)
            self.assertEqual((output / name).read_text(), 'x')
            self.assertEqual((output / name).stat().st_mode & 0o7777, 0o755)

    def test_regular_file_and_modes(self):
        self.run_archive('dist/remote-mcp.js')

    def test_rejects_escape_unknown_and_links(self):
        for name, kind in [('../escape', tarfile.REGTYPE), ('/tmp/escape', tarfile.REGTYPE), ('outputs/private', tarfile.REGTYPE), ('dist/link', tarfile.SYMTYPE), ('dist/hard', tarfile.LNKTYPE), ('dist/device', tarfile.CHRTYPE)]:
            with self.subTest(name=name, kind=kind), self.assertRaises(ValueError):
                self.run_archive(name, kind)

if __name__ == '__main__':
    unittest.main()

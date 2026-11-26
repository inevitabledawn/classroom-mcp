import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('binding', Path(__file__).with_name('bind-user.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class BindingTests(unittest.TestCase):
    def test_add_and_idempotent(self):
        routes = module.binding('pilot', 'alice', {'CLASSROOM_PORT': '47231'}, {})
        self.assertEqual(routes, {'alice': 47331})
        self.assertEqual(module.binding('pilot', 'alice', {'CLASSROOM_PORT': '47231'}, routes), routes)
        self.assertEqual(module.binding('second', 'bob', {'CLASSROOM_PORT': '47232'}, routes), {'alice': 47331, 'bob': 47332})

    def test_rebinding_and_invalid_input(self):
        for tenant, subject, port, routes in [('../pilot', 'alice', '47231', {}), ('pilot', 'a\nb', '47231', {}), ('pilot', 'alice', '80', {}), ('pilot', 'alice', '47232', {'alice': 47331}), ('pilot', 'bob', '47231', {'alice': 47331})]:
            with self.assertRaises(ValueError):
                module.binding(tenant, subject, {'CLASSROOM_PORT': port}, routes)

if __name__ == '__main__':
    unittest.main()

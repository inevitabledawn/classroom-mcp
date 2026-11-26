"""Extract an application-only release into a new empty directory (Python 3.11)."""
from pathlib import Path, PurePosixPath
import sys
import tarfile


def extract(archive, destination):
    destination = Path(destination)
    if any(destination.iterdir()):
        raise ValueError('release_directory_not_empty')
    with tarfile.open(archive) as tar:
        members = tar.getmembers()
        total = 0
        for item in members:
            path = PurePosixPath(item.name)
            if path.is_absolute() or '..' in path.parts or not path.parts or path.parts[0] not in {'dist', 'native', 'ops', 'package.json', 'package-lock.json'} or not (item.isfile() or item.isdir()):
                raise ValueError('invalid_release_archive')
            total += item.size
            if total > 128 * 1024 * 1024:
                raise ValueError('release_too_large')
            item.uid = item.gid = 0
            item.uname = item.gname = 'root'
            item.mode = 0o755 if item.isdir() or item.mode & 0o111 else 0o644
        # Paths and all link/special-file types are validated before any extraction.
        tar.extractall(destination, members=members)


if __name__ == '__main__':
    extract(*sys.argv[1:])

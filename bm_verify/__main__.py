"""Allow invoking via `python3 -m bm_verify`."""

import sys

from .cli import main

if __name__ == "__main__":
    sys.exit(main())

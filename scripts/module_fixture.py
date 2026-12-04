"""Fixture servers on which MEC is set up.

A brand-new data directory starts with the MEC and rack modules off (they
need connection settings first). A smoke that exercises them says so before
the server starts, the way an administrator would have turned them on: a
`modules.json` that names no module leaves every module on.
"""
import os
import pathlib


def all_on(data_dir):
    directory = pathlib.Path(data_dir)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor = os.open(directory / 'modules.json', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as handle:
        handle.write('{"version": 1, "modules": {}}\n')

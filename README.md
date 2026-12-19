# Inside the Towns HQ

Private internal resource for Inside the Towns, focused on site improvement and sponsor management only.

See [hq/README.md](hq/README.md) for local preview, tests, deployment preparation and the manual launch gates. Start the local preview using `node hq/server.mjs`.

This repository previously supported an unrelated internal system, now retired. Its historical code and documentation remain in the repository, but they are not part of HQ. Its deployment and secret-rotation workflows are removed in the HQ launch branch. Do not launch any of the old application, copy its records, or reuse its infrastructure or secrets. The public Inside the Towns site remains entirely separate and read-only to HQ.

"""Admin CLI for project access tokens. Runs inside the agent container, so only someone with Docker
access on the host (already full admin) can use it; there is deliberately no HTTP endpoint for this.

    docker exec tn-agent python project_token.py list
    docker exec tn-agent python project_token.py rotate <project_id>
"""
import sys

import settings as S
from project_registry import ProjectRegistry


def main(argv):
    registry = ProjectRegistry(S.PROJECTS_DB_PATH)
    if len(argv) == 1 and argv[0] == "list":
        for project in registry.list():
            print(f"{project['project_id']}\t{project['project_name']}")
        return 0
    if len(argv) == 2 and argv[0] == "rotate":
        token = registry.rotate_token(argv[1])
        if token is None:
            print(f"no project with id {argv[1]!r} (run: python project_token.py list)", file=sys.stderr)
            return 1
        print(token)
        print("The old token no longer works. Paste this one into the project's 'Restore access' box.",
              file=sys.stderr)
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

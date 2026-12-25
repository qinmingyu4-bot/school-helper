"""B-only maintenance run by the Mac after both release checks, outside rollback."""
import shutil


def rollback_ready(revision, serial):
    base, guard, unit, _, marker = layout(revision, serial)
    held = list(DROP.glob(unit.name + ".held-*"))
    if not held:
        return False
    check(len(held) == 1, "Ambiguous rollback unit")
    token = held[0].name.split(".held-")[1]
    check(re.fullmatch("[a-f0-9]{32}", token), "Invalid rollback token")
    permit = RUNTIME / ("access-" + token + ".held")
    for item in (guard, held[0], permit):
        trusted(item)
    check(permit.read_text() == revision + "\n", "Rollback admission mismatch")
    validate_policy(guard.read_text(), held[0].read_text(), revision, serial)
    check(marker.is_file() and marker.resolve() == marker, "Missing prior B startup marker")
    return True


def plan_retention(state):
    parent = ROOT / "releases"
    slots = {}
    for path in parent.iterdir():
        match = re.fullmatch(r"([a-f0-9]{12})\.b([1-9][0-9]{0,5})", path.name)
        if not match or int(match[2]) < 89:
            continue
        serial = int(match[2])
        if serial > state["serial"]:
            continue
        if serial < state["serial"] and not any(DROP.glob(f"96-b{serial}-staff.conf.held-*")):
            # Failed staging attempts are diagnostic evidence, never rollback slots.
            continue
        trusted(path, True)
        stamp = path / ".release-commit"
        trusted(stamp)
        revision = stamp.read_text().strip()
        check(layout(revision, serial)[0] == path and serial not in slots, "Ambiguous B release")
        slots[serial] = (path, revision)
    current = state["serial"]
    check(slots[current] == (CURRENT.resolve(strict=True), state["revision"]), "Wrong active B slot")
    keep = [slots[current][0]]
    remove = []
    for serial in sorted(slots, reverse=True):
        path, revision = slots[serial]
        if serial < current and rollback_ready(revision, serial):
            (keep if len(keep) < 5 else remove).append(path)
    return keep, remove


def safe_package(path):
    trusted(path, True)
    check(path.parent == ROOT / "releases" and path != CURRENT.resolve(strict=True), "Protected path")
    # Never descend through a mount, including a bind mount of the same device.
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        mount = Path(line.split()[4])
        check(path != mount and path not in mount.parents, "Mounted release content")
    names = {item.name for item in path.iterdir()}
    allowed = {item.name for item in CURRENT.iterdir()}
    check({"server.js", "package.json", "node_modules", "public"} <= names <= allowed,
          "Review unexpected package contents")
    for name in ("node_modules", "public"):
        trusted(path / name, True)
    for name in ("server.js", "package.json"):
        trusted(path / name)


def prune_packages(state, keep, remove):
    check(len(keep) == 5 or not remove, "Insufficient rollback history")
    check(shutil.rmtree.avoids_symlink_attacks and not set(keep).intersection(remove), "Unsafe cleanup")
    for path in keep[1:] + remove:
        safe_package(path)
    check(live() == state, "B changed before cleanup")
    for path in remove:
        check(CURRENT.resolve(strict=True) == keep[0], "Active B release changed")
        safe_package(path)
        shutil.rmtree(path)
    check(live() == state, "B changed during cleanup")
    return dict(kept=[p.name for p in keep], removed=len(remove))


def maintain(req, commit):
    trusted(RUN, True)
    with (RUN / "actions.lock").open("a") as actions, (RUN / "controller.lock").open("a") as controller:
        fcntl.flock(actions, fcntl.LOCK_EX)
        fcntl.flock(controller, fcntl.LOCK_EX | fcntl.LOCK_NB)
        receipt = RUN / "verified"
        trusted(receipt)
        state = live()
        check(json.loads(receipt.read_bytes()) == dict(commit=commit, state=state)
              and state["revision"] == req["target"], "Missing B verification")
        keep, remove = plan_retention(state)
        check(len(keep) >= 2 and (keep[1] / ".release-commit").read_text().strip() == req["base"],
              "Previous release not protected")
        return prune_packages(state, keep, remove)

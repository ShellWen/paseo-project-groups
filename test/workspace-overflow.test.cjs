const assert = require("node:assert/strict");
const { test } = require("node:test");
const { act } = require("react-test-renderer");
const { fills, flattenStyle, makeHarness, ref } = require("./helpers/loader.cjs");

const [api, web] = ["Api", "Web"].map((displayName) => ({
  ref: ref("project", "host-a", displayName), hostId: "host-a", displayName, rootPath: `/${displayName}`, iconRevision: null,
}));

function tasks(project, numbers) {
  return [...numbers].map((number) => {
    const name = `${project.displayName}${number}`;
    return {
      ref: ref("workspace", "host-a", name), hostId: "host-a", id: name, name, title: name,
      project: project.ref, projectDisplayName: project.displayName, status: "done", indicator: "done",
      background: false, pinnedAt: null, labels: [], createdAt: "2026-01-01T10:00:00Z", lastPromptAt: null,
    };
  });
}

function mount(t, workspaces, options = {}) {
  const harness = makeHarness({
    locale: "en", projects: [api], workspaces, appearance: { workspaceLimit: "5" }, ...options,
  });
  const { root } = harness.mount();
  t.after(() => harness.unmount());
  const measure = () => {
    for (const clip of root.findAllByType("AnimatedView").filter((node) => node.props["aria-hidden"])) {
      act(() => clip.children[0].props.onLayout({
        nativeEvent: { layout: { width: 280, height: 140 } },
      }));
    }
  };
  return {
    harness, root, measure,
    rows: () => root.findAllByType("Pressable")
      .map((node) => node.props.accessibilityLabel)
      .filter((label) => /^(Open |Show (\d+ more|less)$)/.test(label))
      .map((label) => label.replace(/^Open /, "")),
    press(label, finish = true) {
      const button = root.findByProps({ accessibilityLabel: label, accessibilityRole: "button" });
      act(() => button.props.onPress());
      if (finish) measure();
    },
  };
}

test("Paseo's default keeps the first seven, unfinished work and the open workspace", (t) => {
  const workspaces = tasks(api, "123456789abcdef");
  for (const [i, status] of ["running", "waiting", "attention", "needs_input", "failed"].entries()) {
    workspaces[8 + i].indicator = workspaces[8 + i].status = status;
  }
  const { harness, rows, press } = mount(t, workspaces, { appearance: {}, activeWorkspace: workspaces.at(-1).ref });
  const first = ["Api1", "Api2", "Api3", "Api4", "Api5", "Api6", "Api7"];
  const short = ["Apif", ...first, "Api9", "Apia", "Apib", "Apic", "Apid", "Show 2 more"];
  assert.deepEqual(rows(), short);
  press("Show 2 more");
  assert.deepEqual(rows().filter((name) => name !== "Show less"), workspaces.map((item) => item.title));
  press("Show less");
  assert.deepEqual(rows(), short);
  for (const index of [7, 13]) workspaces[index].indicator = workspaces[index].status = "running";
  act(() => harness.rerender());
  assert.deepEqual(rows(), workspaces.map((item) => item.title));
});

test("changing the limit shortens expanded projects and Show all removes the toggle", (t) => {
  const appearance = { workspaceLimit: "3" };
  const workspaces = tasks(api, "12345678");
  workspaces[7].indicator = workspaces[7].status = "running";
  const { harness, rows, press } = mount(t, workspaces, { appearance });
  assert.deepEqual(rows(), ["Api1", "Api2", "Api3", "Show 5 more"]);
  press("Show 5 more");
  appearance.workspaceLimit = "1";
  act(() => harness.rerender());
  assert.deepEqual(rows(), ["Api1", "Show 7 more"]);
  appearance.workspaceLimit = "all";
  act(() => harness.rerender());
  assert.deepEqual(rows(), workspaces.map((item) => item.title));
});

test("five listed workspaces need no disclosure, even with pinned and background tasks", (t) => {
  const [pin, hidden, ...listed] = tasks(api, "7612345");
  const { rows } = mount(t, [{ ...pin, pinnedAt: pin.createdAt }, { ...hidden, background: true }, ...listed]);
  assert.deepEqual(rows(), ["Api7", "Api1", "Api2", "Api3", "Api4", "Api5"]);
});

test("the active workspace takes the fifth slot only while the sorted list is shortened", (t) => {
  const [hidden, active, ...others] = tasks(api, "87654321");
  const { rows, press } = mount(t, [{ ...hidden, background: true }, active, ...others], { activeWorkspace: active.ref });
  const short = ["Api1", "Api2", "Api3", "Api4", "Api7", "Show 2 more"];
  assert.deepEqual(rows(), short);
  press("Show 2 more");
  assert.deepEqual(rows(), ["Api1", "Api2", "Api3", "Api4", "Api5", "Show less", "Api6", "Api7"]);
  press("Show less");
  assert.deepEqual(rows(), short);
});

test("By status lets a sub-project show more without expanding its parent's list", (t) => {
  const { rows, press } = mount(t, [...tasks(api, "123456"), ...tasks(web, "1234567")], {
    mode: "status", projects: [api, web], parents: { [web.ref.key]: api.ref.key },
  });
  const parent = ["Api1", "Api2", "Api3", "Api4", "Api5", "Show 1 more"];
  assert.deepEqual(rows(), [...parent, "Web1", "Web2", "Web3", "Web4", "Web5", "Show 2 more"]);
  press("Show 2 more");
  assert.deepEqual(rows(), [...parent, "Web1", "Web2", "Web3", "Web4", "Web5", "Show less", "Web6", "Web7"]);
});

test("a keyboard jump reveals a child beyond the preview and the project can be shortened again", (t) => {
  const workspaces = tasks(api, "1234567");
  const agents = [workspaces[0], workspaces[6]].map(({ ref: workspace, title }) => ({
    ref: ref("agent", "host-a", title), workspace, title, background: false, status: "idle",
  }));
  agents[1].parentAgent = agents[0].ref;
  const { harness, rows, press } = mount(t, workspaces, { agents });
  assert.ok(!rows().includes("Api7"));
  act(() => assert.equal(harness.fireKeyOnAgent(agents[0].ref.key, "]"), true));
  assert.deepEqual(harness.openedAgents, [agents[1].ref]);
  assert.ok(rows().includes("Api7"));
  press("Show less");
  assert.ok(!rows().includes("Api7"));
});

test("clipped children share the button's rail until visible, including when reversing direction", (t) => {
  const workspaces = [...tasks(api, "1234567"), ...tasks(web, "1")];
  const agents = [workspaces[0], ...workspaces.slice(5)].map(({ ref: workspace, title }) => ({
    ref: ref("agent", "host-a", title), workspace, title, background: false, status: "idle",
  }));
  for (const child of agents.slice(1)) child.parentAgent = agents[0].ref;
  const { root, press, measure } = mount(t, workspaces, {
    projects: [api, web], agents, syncRect: true,
    rowTop(element) {
      const row = element.props.children?.props;
      if (row?.accessibilityLabel?.startsWith("Show ")) return 150;
      return { Api1: 10, Api6: 180, Api7: 210, Web1: 300 }[row?.reference?.id] ?? 0;
    },
  });
  const rail = () => root.find((node) => node.props.rail?.parentKey === agents[0].ref.key).props;
  const ends = () => Array.from(rail().rail.children, (child) => child.y).sort((a, b) => a - b);
  const toggle = () => root.findByProps({ accessibilityLabel: "Show 2 more" });
  assert.deepEqual(ends(), [164, 314]);
  act(() => toggle().props.onHoverIn());
  assert.equal(rail().tone, "active");
  assert.equal(flattenStyle(toggle().props.style({ pressed: false })).backgroundColor, fills.related);
  press("Show 2 more", false);
  assert.deepEqual(ends(), [164, 314]);
  press("Show less");
  assert.deepEqual(ends(), [164, 314]);
  press("Show 2 more", false);
  measure();
  assert.deepEqual(ends(), [194, 224, 314]);
  press("Show less");
  assert.deepEqual(ends(), [164, 314]);
});

test("reordering a preview keeps the rest of a long project in order", async (t) => {
  const workspaces = Array.from({ length: 40 }, (_, i) => tasks(api, [String(i).padStart(2, "0")])[0]);
  const { harness, rows, root } = mount(t, workspaces, { compact: true });
  assert.deepEqual(rows(), ["Api00", "Api01", "Api02", "Api03", "Api04", "Show 35 more"]);
  const click = (label) => act(async () => {
    root.findByProps({ accessibilityRole: "button", accessibilityLabel: label }).props.onPress();
    await new Promise(setImmediate);
  });
  await click("Actions for Api03");
  await click("Move down");
  const keys = workspaces.map((item) => item.ref.key);
  [keys[3], keys[4]] = [keys[4], keys[3]];
  assert.deepEqual(harness.savedWorkspaceOrders.at(-1).projects[api.ref.key], keys);
});

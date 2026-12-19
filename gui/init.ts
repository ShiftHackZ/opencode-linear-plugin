import plugin from "@opencode/plugin";
import ui from "@opencode/ui";
import { localApi } from "./api";
import { signInDialog } from "./sign-in";

interface Account {
  name: string;
  alias: string;
  enabled: boolean;
  readOnly: boolean;
}

const labels = {
  connected: "Connected",
  disabled: "Disabled",
  failed: "Connection failed",
  needs_auth: "Sign-in required",
  pending: "Connecting…",
};
interface Mcp {
  name: string;
  integrationID?: string;
  status: { status: keyof typeof labels };
}

const page = "linear-accounts";
const aliasHint =
  "Use 2–24 lowercase letters, numbers, or hyphens, starting with a letter.";

export default plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const app = ctx.GetService("App");
  const changed = ctx.CreateSignal();
  const alias = ctx.CreateEditor();
  const { rpc, request, signOut } = localApi(ctx);
  const signIn = signInDialog(ctx, refresh);
  let accounts: Account[] | undefined;
  let connections: Mcp[] = [];
  let isReadOnly = false;
  let isBusy = false,
    isLoading = false;
  let error = "",
    loadError = "";
  let revision = 0;

  const listMcp = () => request<Mcp[]>("GET", "/api/mcp");
  async function refresh() {
    const current = ++revision;
    isLoading = true;
    loadError = "";
    changed.Fire();
    try {
      const data = await rpc<{ accounts: Account[] }>("list");
      const servers = await listMcp();
      if (
        !Array.isArray(data.accounts) ||
        !Array.isArray(servers) ||
        servers.some((item) => !item?.status?.status)
      )
        throw new Error("Invalid account data");
      if (current !== revision) return;
      accounts = data.accounts;
      connections = servers;
    } catch {
      if (current === revision)
        loadError = "Could not load Linear accounts. Refresh to try again.";
    } finally {
      if (current === revision) {
        isLoading = false;
        changed.Fire();
      }
    }
  }
  let isSettingsOpen = false;
  let pending: TaskHandle | undefined;
  function schedule() {
    if (!isSettingsOpen) return;
    if (pending) task.cancel(pending);
    pending = task.delay(0.25, () => {
      pending = undefined;
      if (isSettingsOpen && !isBusy) task.spawn(refresh);
    });
  }
  server.OnEvent("mcp.status.changed", { server: "local" }).Connect(schedule);
  server.OnEvent("credential.updated", { server: "local" }).Connect(schedule);
  server.Connected.Connect(schedule);
  app.RouteChanged.Connect(({ settingsPage }) => {
    if (!isSettingsOpen || settingsPage === `${ctx.id}.${page}`) return;
    isSettingsOpen = false;
    if (pending) task.cancel(pending);
    pending = undefined;
    changed.Fire();
  });

  async function run(action: () => Promise<void>) {
    if (isBusy) return;
    isBusy = true;
    error = "";
    changed.Fire();
    try {
      await action();
    } catch (cause) {
      error = String(cause);
    } finally {
      isBusy = false;
      await refresh();
    }
  }

  function add() {
    const value = alias.Text().trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]{1,23}$/.test(value)) {
      error = aliasHint;
      changed.Fire();
      return;
    }
    return run(async () => {
      await rpc("add", { alias: value, readOnly: isReadOnly });
      alias.SetText("");
      isReadOnly = false;
    });
  }

  function row(account: Account) {
    const { name, enabled } = account;
    const mcp = connections.find((item) => item.name === name);
    const id = mcp?.integrationID;
    const status = mcp?.status.status ?? (enabled ? "pending" : "disabled");
    async function manage() {
      const choice = await ctx.GetService("Menu").OpenAsync({
        anchorKey: name,
        align: "end",
        items: [
          {
            id: "sign-in",
            title: "Sign in",
            enabled: !!id && enabled && status !== "connected",
          },
          { id: "sign-out", title: "Sign out", enabled: !!id },
          { id: "toggle", title: enabled ? "Disable" : "Enable" },
          { id: "remove", title: "Remove…", danger: true },
        ],
      });
      if (choice === "sign-in" && id) signIn(account.alias, id);
      if (choice === "sign-out" && id) await run(() => signOut(id));
      if (choice === "toggle")
        await run(() => rpc<void>("enable", { name, enabled: !enabled }));
      if (
        choice === "remove" &&
        (await ctx.GetService("Dialog").ConfirmAsync({
          title: `Remove ${account.alias}?`,
          body: "This removes the connection and its saved sign-in from OpenCode.",
          confirmLabel: "Remove",
          destructive: true,
        }))
      )
        await run(async () => {
          const currentID = (await listMcp()).find(
            (item) => item.name === name,
          )?.integrationID;
          if (currentID) await signOut(currentID);
          await rpc("remove", { name });
        });
    }
    return ui.settingsRow(
      {
        id: name,
        title: `${account.alias} · ${labels[status]}`,
        description: `${account.readOnly ? "Read-only" : "Read-write"} · MCP: ${name}`,
      },
      ui.button({
        key: name,
        text: "Manage",
        label: `Manage ${account.alias}`,
        disabled: isBusy || isLoading,
        onPress: manage,
      }),
    );
  }

  ctx.AddSettingsPage({
    id: page,
    title: "Linear",
    icon: `${ctx.id}:logo`,
    description:
      "Connect each Linear workspace or account separately. The alias helps you select it in a conversation.",
    entries: [
      {
        id: "add",
        title: "Add a Linear account",
        keywords: "linear workspace oauth mcp",
      },
    ],
    renderActions: (view) =>
      view.Memo("refresh", changed.Version(), () =>
        ui.button({
          text: "Refresh",
          disabled: isBusy || isLoading,
          onPress: () => {
            error = "";
            return refresh();
          },
        }),
      ),
    render: (view) => {
      if (!isSettingsOpen) {
        isSettingsOpen = true;
        task.defer(() => {
          if (isSettingsOpen && !isBusy) return refresh();
        });
      }
      return view.Memo(
        "accounts",
        `${changed.Version()}:${alias.Version()}`,
        () =>
          ui.col({ w: "full", gap: 14 }, [
            ui.settingsList({ title: "Add an account" }, [
              ui.settingsRow(
                { id: "add", title: "Account alias", description: aliasHint },
                ui.field({
                  key: "alias",
                  editor: alias,
                  label: "Account alias",
                  placeholder: "e.g. work",
                  w: 180,
                  disabled: isBusy,
                  onSubmit: add,
                }),
              ),
              ui.settingsRow(
                {
                  id: "read-only",
                  title: "Read-only access",
                  description:
                    "Use Linear’s read-only endpoint for this connection.",
                },
                ui.switch({
                  label: "Read-only access",
                  checked: isReadOnly,
                  disabled: isBusy,
                  onChange: (event) => {
                    isReadOnly = !!event.checked;
                    changed.Fire();
                  },
                }),
              ),
              ui.settingsRow(
                {
                  id: "save",
                  title: "Save connection",
                  description:
                    "Choose the matching account and workspace on Linear’s consent screen.",
                },
                ui.button({
                  text: "Add account",
                  variant: "contrast",
                  disabled: isBusy || !alias.Text().trim(),
                  onPress: add,
                }),
              ),
            ]),
            (error || loadError) &&
              ui.text(error || loadError, {
                role: "alert",
                color: "status-danger",
                wrap: true,
              }),
            !accounts &&
              !loadError &&
              ui.text("Loading accounts…", { role: "status" }),
            accounts &&
              !loadError &&
              ui.settingsList(
                { title: "Connections" },
                accounts.length
                  ? accounts.map(row)
                  : [
                      ui.settingsRow({
                        id: "empty",
                        title: "No Linear accounts added yet.",
                      }),
                    ],
              ),
            ui.text(
              "In chat, name the alias you want to use, for example: “Using Linear work, show my open issues.”",
              { size: 12, color: "text-weak", wrap: true },
            ),
          ]),
      );
    },
  });
  ctx.AddCommand({
    id: "accounts",
    title: "Linear",
    keywords: "manage linear accounts workspace oauth mcp",
    run: () => ctx.GetService("Layout").OpenSettings(page),
  });
});

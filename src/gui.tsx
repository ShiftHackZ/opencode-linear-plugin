import {
  Command,
  Plugin,
  SettingsPage,
  usePlugin,
  type Context,
} from "@opencode/plugin/gui";
import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import {
  aliasHint,
  aliasPattern,
  LinearAccounts,
  type Account,
} from "./rpc.js";
import { LinearSignIn } from "./sign-in.js";
import logo from "./linear.svg?raw";

const settingsID = "linear-accounts";
const title = "Linear";
const statusLabels = {
  connected: "Connected",
  disabled: "Disabled",
  failed: "Connection failed",
  needs_auth: "Sign-in required",
  pending: "Connecting…",
};

async function loadView(ctx: Context) {
  const [{ accounts }, { data }] = await Promise.all([
    ctx.client.rpc(LinearAccounts).list({}),
    ctx.client.mcp.list(),
  ]);
  return {
    accounts,
    servers: new Map(data.map((server) => [server.name, server])),
  };
}

const viewCache = new WeakMap<Context, Awaited<ReturnType<typeof loadView>>>();

function LinearSettings() {
  const ctx = usePlugin();
  const ui = ctx.ui;
  const rpc = () => ctx.client.rpc(LinearAccounts);
  const [alias, setAlias] = createSignal("");
  const [readOnly, setReadOnly] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [view, { refetch }] = createResource(
    async () => {
      const result = await loadView(ctx);
      viewCache.set(ctx, result);
      return result;
    },
    { initialValue: viewCache.get(ctx) },
  );

  const events = new AbortController();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRefresh = () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      void refetch();
    }, 250);
  };
  onCleanup(() => {
    events.abort();
    if (refreshTimer) clearTimeout(refreshTimer);
  });
  void (async () => {
    for await (const event of ctx.client.event.subscribe({
      types: ["mcp.status.changed", "credential.updated"],
      signal: events.signal,
    })) {
      if (
        event.type === "mcp.status.changed" ||
        event.type === "credential.updated"
      )
        scheduleRefresh();
    }
  })().catch(() => {
    /* Refresh remains available if the event stream ends. */
  });

  async function run(action: () => Promise<unknown>, failure: string) {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      const message =
        cause && typeof cause === "object" && "message" in cause
          ? cause.message
          : undefined;
      setError(typeof message === "string" ? `${failure} ${message}` : failure);
    } finally {
      void refetch();
      setBusy(false);
    }
  }

  function add() {
    const value = alias().trim().toLowerCase();
    if (!aliasPattern.test(value)) {
      setError(aliasHint);
      return;
    }
    void run(async () => {
      await rpc().add({ alias: value, readOnly: readOnly() });
      setAlias("");
      setReadOnly(false);
    }, "Could not add the Linear account.");
  }

  async function clearCredentials(integrationID: string) {
    const { data } = await ctx.client.integration.get({ integrationID });
    for (const connection of data.connections) {
      if (connection.type === "credential") {
        await ctx.client.credential.remove({ credentialID: connection.id });
      }
    }
  }

  async function remove(account: Account) {
    const confirmed = await ctx.dialogs.confirm({
      title: `Remove ${account.alias}?`,
      description:
        "This removes the connection and its saved sign-in from OpenCode.",
      confirm: "Remove",
      danger: true,
    });
    if (!confirmed) return;
    await run(async () => {
      const { data } = await ctx.client.mcp.list();
      const integrationID = data.find(
        (server) => server.name === account.name,
      )?.integrationID;
      if (integrationID) await clearCredentials(integrationID);
      await rpc().remove({ name: account.name });
    }, "Could not remove the Linear account.");
  }

  function signIn(account: Account, integrationID: string) {
    ctx.dialogs.open((dialog) => (
      <LinearSignIn
        alias={account.alias}
        integrationID={integrationID}
        onDone={() => {
          void refetch();
          dialog.close();
        }}
      />
    ));
  }

  return (
    <ui.SettingsLayout
      title={title}
      description="Connect each Linear workspace or account separately. The alias helps you select it in a conversation."
      actions={<ui.Button onClick={() => void refetch()}>Refresh</ui.Button>}
    >
      <ui.SettingsSection title="Add an account">
        <ui.SettingsRow id="add" title="Account alias" description={aliasHint}>
          <ui.TextInput
            label="Account alias"
            placeholder="e.g. work"
            value={alias()}
            onInput={setAlias}
            onSubmit={add}
            disabled={busy()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          title="Read-only access"
          description="Use Linear’s read-only endpoint for this connection."
        >
          <ui.Switch
            label="Read-only access"
            hideLabel
            checked={readOnly()}
            onChange={setReadOnly}
            disabled={busy()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          title="Save connection"
          description="Choose the matching account and workspace on Linear’s consent screen."
        >
          <ui.Button
            variant="contrast"
            onClick={add}
            disabled={busy() || !alias().trim()}
          >
            Add account
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>

      <Show when={error() || view.error}>
        <p role="alert">
          {error() || "Could not load Linear accounts. Refresh to try again."}
        </p>
      </Show>
      <Show when={!view.error && view()}>
        {(data) => (
          <ui.SettingsSection
            title="Connections"
            footer="In chat, name the alias you want to use, for example: “Using Linear work, show my open issues.”"
          >
            <Show when={data().accounts.length === 0}>
              <p>No Linear accounts added yet.</p>
            </Show>
            <For each={data().accounts}>
              {(account) => {
                const server = () => data().servers.get(account.name);
                const state = () =>
                  server()?.status.status ??
                  (account.enabled ? "pending" : "disabled");
                const integrationID = () => server()?.integrationID;
                return (
                  <ui.SettingsRow
                    title={`${account.alias} · ${statusLabels[state()]}`}
                    description={`${account.readOnly ? "Read-only" : "Read-write"} · MCP: ${account.name}`}
                  >
                    <ui.Menu
                      label={`Manage ${account.alias}`}
                      disabled={busy()}
                      items={[
                        {
                          label: "Sign in",
                          disabled:
                            !integrationID() ||
                            !account.enabled ||
                            state() === "connected",
                          onSelect: () => {
                            const id = integrationID();
                            if (id) signIn(account, id);
                          },
                        },
                        {
                          label: "Sign out",
                          disabled: !integrationID(),
                          onSelect: () => {
                            const id = integrationID();
                            if (id)
                              void run(
                                () => clearCredentials(id),
                                "Could not sign out of Linear.",
                              );
                          },
                        },
                        {
                          label: account.enabled ? "Disable" : "Enable",
                          onSelect: () =>
                            void run(
                              () =>
                                rpc().enable({
                                  name: account.name,
                                  enabled: !account.enabled,
                                }),
                              "Could not change the account’s availability.",
                            ),
                        },
                        {
                          label: "Remove…",
                          onSelect: () => void remove(account),
                        },
                      ]}
                    />
                  </ui.SettingsRow>
                );
              }}
            </For>
          </ui.SettingsSection>
        )}
      </Show>
    </ui.SettingsLayout>
  );
}

export default Plugin.define({
  icons: { logo },
  setup(ctx) {
    ctx.add(SettingsPage, {
      id: settingsID,
      icon: ctx.icons.logo,
      title,
      entries: [
        {
          id: "add",
          title: "Add a Linear account",
          keywords: "linear workspace oauth mcp",
        },
      ],
      render: () => <LinearSettings />,
    });
    ctx.add(Command, {
      id: "accounts",
      title,
      keywords: "manage linear accounts workspace oauth mcp",
      run: () => ctx.layout.settings(settingsID),
    });
  },
});

import { randomBytes } from "node:crypto"
import { Plugin } from "@opencode/plugin"
import { accountList, LinearAccounts, pluginID, type Account } from "./rpc.js"

const endpoint = "https://mcp.linear.app/mcp"
const storageKey = "accounts"

type AccountState = {
  accounts: Account[]
  queue: Promise<void>
  registries: Set<() => Promise<void>>
}

// OpenCode evaluates local plugins separately at each location. Share the
// write queue and registry callbacks across those evaluations in the server.
const stateKey = Symbol.for("opencode-linear-plugin.accounts.v1")
const host = globalThis as typeof globalThis & { [stateKey]?: AccountState }
const state = host[stateKey] ??= { accounts: [], queue: Promise.resolve(), registries: new Set() }

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const result = state.queue.then(work)
  state.queue = result.then(() => undefined, () => undefined)
  return result
}

export default Plugin.define({
  id: pluginID,
  async setup(ctx) {
    const reload = () => ctx.mcp.reload()

    async function save(next: Account[]) {
      await ctx.storage.set(storageKey, next)
      state.accounts = next
      const active = [...state.registries]
      const results = await Promise.allSettled(active.map((reconcile) => reconcile()))
      if (results.some((result, index) => result.status === "rejected" && state.registries.has(active[index]))) {
        throw new Error("The change was saved, but OpenCode could not refresh all MCP connections. Use /reload to retry.")
      }
    }

    return serialize(async () => {
      state.accounts = accountList.parse((await ctx.storage.get(storageKey)) ?? [])

      await ctx.mcp.transform((editor) => {
        for (const account of state.accounts) {
          editor.set(account.name, {
            type: "remote",
            url: account.readOnly ? `${endpoint}/readonly` : endpoint,
            ...(account.readOnly ? { oauth: { scope: "read" } } : {}),
            disabled: !account.enabled,
          })
        }
      })

      await ctx.session.hook("context", (event) => {
        const enabled = state.accounts.filter((account) => account.enabled)
        if (!enabled.length) return

        event.system.push({
          type: "text",
          text: [
            "Linear connections are independent. Configured aliases and their MCP namespaces:",
            ...enabled.map(({ alias, name, readOnly }) => `- ${alias}: ${name}${readOnly ? " (read-only)" : ""}`),
            "When more than one Linear connection is available and the request does not identify a workspace or account, ask which to use before calling a Linear tool. If the requested account cannot be used, report that instead of falling back to another account.",
          ].join("\n"),
        })
      })

      await ctx.rpc.register(LinearAccounts, {
        list: async () => ({ accounts: state.accounts }),
        add: (input, rpc) => serialize(async () => {
          if (state.accounts.some((account) => account.alias === input.alias)) {
            return rpc.error("conflict", `The alias "${input.alias}" already exists.`, {})
          }

          const account = {
            ...input,
            name: `linear_${input.alias}_${randomBytes(6).toString("hex")}`,
            enabled: true,
          }
          await save([...state.accounts, account])
          return account
        }),
        enable: (input, rpc) => serialize(async () => {
          const current = state.accounts.find((account) => account.name === input.name)
          if (!current) return rpc.error("conflict", "This account was removed in another window.", {})

          const updated = { ...current, enabled: input.enabled }
          await save(state.accounts.map((account) => account.name === updated.name ? updated : account))
          return updated
        }),
        remove: ({ name }) => serialize(async () => {
          await save(state.accounts.filter((account) => account.name !== name))
          return {}
        }),
      })

      state.registries.add(reload)
      return () => { state.registries.delete(reload) }
    })
  },
})

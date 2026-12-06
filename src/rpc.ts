import { Rpc } from "@opencode/plugin/rpc"
import { z } from "zod"

export const pluginID = "opencode-linear-plugin"

export const aliasPattern = /^[a-z][a-z0-9-]{1,23}$/
export const aliasHint = "Use 2–24 lowercase letters, numbers, or hyphens, starting with a letter."

const alias = z.string().regex(aliasPattern, aliasHint)
const name = z.string().regex(/^linear_[a-z][a-z0-9-]{1,23}_[a-f0-9]{12}$/)
const account = z.strictObject({
  alias,
  name,
  readOnly: z.boolean(),
  enabled: z.boolean(),
})

export type Account = z.infer<typeof account>
export const accountList = z.array(account)

const empty = z.strictObject({})
const accountName = z.strictObject({ name })
const errors = { conflict: z.strictObject({}) }

export const LinearAccounts = Rpc.define({
  id: pluginID,
  methods: {
    list: { input: empty, output: z.strictObject({ accounts: accountList }) },
    add: {
      input: z.strictObject({ alias, readOnly: z.boolean() }),
      output: account,
      errors,
    },
    enable: {
      input: accountName.extend({ enabled: z.boolean() }),
      output: account,
      errors,
    },
    remove: { input: accountName, output: empty },
  },
  events: {},
})

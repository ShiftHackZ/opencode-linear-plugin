import { usePlugin } from "@opencode/plugin/gui"
import { createSignal, onCleanup, onMount, Show } from "solid-js"

export function LinearSignIn(props: { alias: string; integrationID: string; onDone: () => void }) {
  const ctx = usePlugin()
  const ui = ctx.ui
  const [url, setUrl] = createSignal("")
  const [paste, setPaste] = createSignal(false)
  const [code, setCode] = createSignal("")
  const [submitting, setSubmitting] = createSignal(false)
  const [error, setError] = createSignal("")
  const controller = new AbortController()
  const request = { signal: controller.signal }
  const integrationID = props.integrationID
  let attemptID: string | undefined
  let finished = false

  function cancel() {
    if (attemptID && !finished) {
      void ctx.client.integration.oauth.cancel({ integrationID, attemptID }).catch(() => undefined)
    }
  }

  onCleanup(() => {
    controller.abort()
    cancel()
  })

  onMount(() => void start())

  async function start() {
    try {
      const { data } = await ctx.client.integration.get({ integrationID }, request)
      const method = data.methods.find((item) => item.type === "oauth")
      if (!method) throw new Error("OpenCode did not find a Linear OAuth method.")
      if (controller.signal.aborted) return

      const { data: attempt } = await ctx.client.integration.oauth.connect({ integrationID, methodID: method.id })
      attemptID = attempt.attemptID
      if (controller.signal.aborted) {
        cancel()
        return
      }
      if (new URL(attempt.url).origin !== "https://mcp.linear.app") {
        cancel()
        throw new Error("Unexpected Linear sign-in address.")
      }

      setPaste(attempt.paste === true || attempt.mode === "code")
      setUrl(attempt.url)
      while (!controller.signal.aborted) {
        const { data: status } = await ctx.client.integration.oauth.status({ integrationID, attemptID }, request)
        if (status.status === "complete") {
          finished = true
          props.onDone()
          return
        }
        if (status.status !== "pending") {
          finished = true
          setUrl("")
          setPaste(false)
          setError(`Linear sign-in ${status.status}. Close this dialog and try again.`)
          return
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 1000))
      }
    } catch {
      if (!controller.signal.aborted) setError("Could not start or check Linear sign-in. Close this dialog and try again.")
    }
  }

  async function submit() {
    if (!attemptID || submitting() || !code().trim()) return
    setSubmitting(true)
    setError("")
    try {
      await ctx.client.integration.oauth.complete({ integrationID, attemptID, code: code().trim() }, request)
      setCode("")
    } catch {
      if (!controller.signal.aborted) setError("Could not complete sign-in. Check the callback URL or code and try again.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ui.Dialog
      title={`Sign in to Linear: ${props.alias}`}
      description="Open Linear in your browser, then verify the account and workspace on the consent screen."
    >
      <Show when={url()} fallback={<Show when={!error()}><p role="status">Preparing sign-in…</p></Show>}>
        {(address) => <ui.Button variant="contrast" onClick={() => ctx.system.openExternal(address())}>Open Linear in browser</ui.Button>}
      </Show>
      <Show when={paste()}>
        <p>If the callback page doesn’t load after you authorize, paste its full URL here.</p>
        <ui.TextInput label="Callback URL or code" value={code()} onInput={setCode} onSubmit={() => void submit()} />
        <ui.Button onClick={() => void submit()} disabled={!code().trim()} busy={submitting()}>Complete sign-in</ui.Button>
      </Show>
      <Show when={error()}><p role="alert">{error()}</p></Show>
    </ui.Dialog>
  )
}

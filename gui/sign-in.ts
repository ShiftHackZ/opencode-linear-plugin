import ui from "@opencode/ui";
import { localApi, type Integration } from "./api";

interface Attempt {
  url: string;
  attemptID: string;
  paste?: boolean;
  mode?: string;
}

export function signInDialog(ctx: WindowContext, onDone: () => void) {
  const dialog = ctx.GetService("Dialog");
  const { request, integration } = localApi(ctx);
  const changed = ctx.CreateSignal();
  const code = ctx.CreateEditor();
  code.SetText("");
  let alias = "",
    address = "",
    attempt = "",
    error = "";
  let canPaste = false,
    isSubmitting = false;
  let generation = 0;

  function cancel() {
    generation++;
    if (attempt) {
      const path = attempt;
      task.spawn(async () => {
        try {
          await request("DELETE", path);
        } catch {
          /* Already expired. */
        }
      });
    }
    attempt = address = error = "";
    isSubmitting = canPaste = false;
    code.SetText("");
    changed.Fire();
  }

  function isActive(token: number) {
    if (token !== generation) return false;
    if (dialog.IsOpen("sign-in")) return true;
    cancel();
    return false;
  }

  async function start(id: string, token: number) {
    const base = integration(id);
    try {
      const { methods } = await request<Integration>("GET", base);
      if (!isActive(token)) return;
      const method = methods.find((item) => item.type === "oauth");
      if (!method) throw new Error("OAuth unavailable");
      const data = await request<Attempt>("POST", `${base}/connect/oauth`, {
        methodID: method.id,
      });
      const path = `${base}/connect/oauth/${ctx.GetService("Server").EncodeUri(data.attemptID)}`;
      if (
        !isActive(token) ||
        !/^https:\/\/mcp\.linear\.app(?::443)?\//i.test(data.url)
      ) {
        await request("DELETE", path);
        if (generation === token) {
          error = "Unexpected Linear sign-in address.";
          changed.Fire();
        }
        return;
      }
      attempt = path;
      address = data.url;
      canPaste = data.paste === true || data.mode === "code";
      changed.Fire();
      while (isActive(token)) {
        const result = await request<{ status: string }>("GET", path);
        if (!isActive(token)) return;
        if (result.status !== "pending") {
          attempt = address = "";
          canPaste = false;
          code.SetText("");
          if (result.status === "complete") {
            dialog.Close();
            onDone();
          } else {
            error = `Linear sign-in ${result.status}. Close this dialog and try again.`;
            changed.Fire();
          }
          return;
        }
        await task.wait(1);
      }
    } catch {
      if (!isActive(token)) return;
      cancel();
      address = "";
      canPaste = false;
      error =
        "Could not start or check Linear sign-in. Close this dialog and try again.";
      changed.Fire();
    }
  }

  async function submit() {
    if (!attempt || !canPaste || isSubmitting || !code.Text().trim()) return;
    const token = generation;
    isSubmitting = true;
    error = "";
    changed.Fire();
    try {
      await request("POST", `${attempt}/complete`, {
        code: code.Text().trim(),
      });
      if (generation === token) code.SetText("");
    } catch {
      if (generation === token)
        error = "Check the callback URL or code and try again.";
    } finally {
      if (generation === token) {
        isSubmitting = false;
        changed.Fire();
      }
    }
  }

  ctx.AddDialog({
    id: "sign-in",
    onDismiss: cancel,
    render: (view) =>
      view.Memo("sign-in", `${changed.Version()}:${code.Version()}`, () =>
        ui.col({ w: "full", gap: 12 }, [
          ui.dialogHeader({
            title: `Sign in to Linear: ${alias}`,
            description: "Check the account and workspace before authorizing.",
          }),
          ui.col({ w: "full", px: 20, pb: 20, gap: 12 }, [
            !address &&
              !error &&
              ui.text("Preparing sign-in…", { role: "status" }),
            address &&
              ui.button({
                text: "Open Linear in browser",
                variant: "contrast",
                onPress: () => ctx.GetService("System").OpenExternal(address),
              }),
            canPaste &&
              ui.text(
                "If the callback page doesn’t load after you authorize, paste its full URL here.",
                { wrap: true },
              ),
            canPaste &&
              ui.field({
                key: "callback",
                editor: code,
                label: "Callback URL or code",
                placeholder: "Callback URL or code",
                secure: true,
                disabled: isSubmitting,
                onSubmit: submit,
              }),
            canPaste &&
              ui.button({
                text: "Complete sign-in",
                disabled: isSubmitting || !code.Text().trim(),
                onPress: submit,
              }),
            error &&
              ui.text(error, {
                role: "alert",
                color: "status-danger",
                wrap: true,
              }),
          ]),
        ]),
      ),
  });
  return (name: string, id: string) => {
    cancel();
    alias = name;
    dialog.Open("sign-in");
    task.spawn(start, id, generation);
  };
}

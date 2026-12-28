import { CodeSnippet } from "./code-snippet";

const IDENTIFY = `<script>
  window.SupportSealWidget = window.SupportSealWidget || { q: [] };
  window.SupportSealWidget.q.push(["identify", {
    id: user.id, email: user.email, name: user.name
  }]);
  window.SupportSealWidget.q.push(["context", {
    plan: account.plan,
    appVersion: APP_VERSION,
    adminUrl: \`https://admin.yourapp.com/users/\${user.id}\`
  }]);
</script>`;

const SIGN_OUT = `async function signOut() {
  // Before signing out, because a redirect can stop later code.
  window.SupportSealWidget = window.SupportSealWidget || { q: [] };
  window.SupportSealWidget.q.push(["reset"]);
  await auth.signOut();
}`;

/** identify(), context() and reset() examples (FR-CTX-01). */
export function CustomerDetails() {
  return (
    <div className="space-y-6">
      <CodeSnippet title="Show who is writing beside the conversation" code={IDENTIFY} />
      <CodeSnippet title="Clear the chat when a customer signs out" code={SIGN_OUT} />
    </div>
  );
}

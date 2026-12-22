import App from "../App";
import { AuthProvider } from "../auth/AuthProvider";

export default function CloudWorkspace({ onBack }: { onBack: () => void }) {
  return (
    <>
      <div className="account-return">
        <button type="button" className="btn btn-sm" onClick={onBack}>← Local workspace</button>
        <span>Account workspace</span>
      </div>
      <AuthProvider><App /></AuthProvider>
    </>
  );
}

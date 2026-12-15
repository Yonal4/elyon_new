import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { services, isMockMode } from '@/services';
import { Spinner, TextInput } from '@/components/ui/Common';
import { ApiError } from '@/services/api/http';
import { placeholderImage } from '@/content/editorialArt';
import { isEmail } from '@/utils/format';

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/account');
const authImage = placeholderImage('auth-editorial', 'portrait', 4);

export function Login() {
  const { login, loginWithGoogle } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!isEmail(email)) er.email = 'Enter a valid email address';
    if (!password) er.password = 'Enter your password';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      const u = await login({ email, password });
      nav(u.role === 'admin' && !sp.get('next') ? '/admin' : safeNext(sp.get('next')), { replace: true });
    } catch (err) { setErrors({ form: err instanceof Error ? err.message : 'Unable to sign in.' }); }
    finally { setBusy(false); }
  };

  const googleSignIn = async () => {
    setErrors({});
    setBusy(true);
    try {
      const u = await loginWithGoogle();
      nav(u.role === 'admin' && !sp.get('next') ? '/admin' : safeNext(sp.get('next')), { replace: true });
    } catch (err) { setErrors({ form: err instanceof Error ? err.message : 'Unable to sign in.' }); }
    finally { setBusy(false); }
  };

  const reset = async () => {
    if (!isEmail(email)) { setErrors({ email: 'Enter your email first' }); return; }
    try { await services.auth.requestPasswordReset(email); toast.success('If an account exists, a reset link is on its way.'); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : 'Unable to send reset email.'); }
  };

  return (
    <div className="page auth">
      <div className="auth__media" style={{ backgroundImage: `url("${authImage}")` }} />
      <form className="auth__form" onSubmit={submit} noValidate>
        <div><p className="eyebrow muted">Welcome back</p><h1 className="h1 mt-8">Sign in</h1></div>
        {errors.form && <div className="notice notice--err" role="alert">{errors.form}</div>}
        <TextInput label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <TextInput label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <button type="button" className="textbtn" style={{ alignSelf: 'flex-start' }} onClick={reset}>Forgot your password?</button>
        <button className="btn btn--block" disabled={busy}>{busy ? <Spinner /> : 'Sign in'}</button>
        {!isMockMode && <button type="button" className="btn btn--ghost btn--block" disabled={busy} onClick={googleSignIn}>Continue with Google</button>}
        <p className="muted">New to ELYON VOSS? <Link to={`/register${sp.get('next') ? `?next=${encodeURIComponent(sp.get('next')!)}` : ''}`} className="textbtn">Create an account</Link></p>
        {isMockMode && <div className="notice notice--info" style={{ fontSize: 12 }}><strong>Development mock accounts</strong><br />Customer: amara.okafor@example.com / demo-password<br />Admin: admin@elyonvoss.example / admin-demo</div>}
      </form>
    </div>
  );
}

export function Register() {
  const { register } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [f, setF] = useState({ firstName: '', lastName: '', email: '', password: '', marketingOptIn: false, terms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.firstName.trim()) er.firstName = 'Required';
    if (!f.lastName.trim()) er.lastName = 'Required';
    if (!isEmail(f.email)) er.email = 'Enter a valid email address';
    if (f.password.length < 10) er.password = 'Use at least 10 characters';
    if (!f.terms) er.terms = 'You must accept the terms';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      await register({ email: f.email, password: f.password, firstName: f.firstName, lastName: f.lastName, marketingOptIn: f.marketingOptIn });
      nav(safeNext(sp.get('next')), { replace: true });
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields : undefined;
      setErrors({ ...(fields ?? {}), form: err instanceof Error ? err.message : 'Unable to create your account.' });
    } finally { setBusy(false); }
  };

  return (
    <div className="page auth">
      <div className="auth__media" style={{ backgroundImage: `url("${authImage}")` }} />
      <form className="auth__form" onSubmit={submit} noValidate>
        <div><p className="eyebrow muted">Join the Maison</p><h1 className="h1 mt-8">Create account</h1></div>
        {errors.form && <div className="notice notice--err" role="alert">{errors.form}</div>}
        <div className="form-grid">
          <TextInput label="First name" autoComplete="given-name" value={f.firstName} onChange={set('firstName')} error={errors.firstName} />
          <TextInput label="Last name" autoComplete="family-name" value={f.lastName} onChange={set('lastName')} error={errors.lastName} />
          <div className="full"><TextInput label="Email" type="email" autoComplete="email" value={f.email} onChange={set('email')} error={errors.email} /></div>
          <div className="full"><TextInput label="Password" type="password" autoComplete="new-password" value={f.password} onChange={set('password')} error={errors.password} /></div>
        </div>
        <label className="check"><input type="checkbox" checked={f.marketingOptIn} onChange={set('marketingOptIn')} />Keep me informed about new releases and private previews.</label>
        <div><label className="check"><input type="checkbox" checked={f.terms} onChange={set('terms')} /><span>I agree to the <Link to="/terms" className="textbtn">Terms</Link> and <Link to="/privacy" className="textbtn">Privacy Policy</Link>.</span></label>{errors.terms && <span className="field__err">{errors.terms}</span>}</div>
        <button className="btn btn--block" disabled={busy}>{busy ? <Spinner /> : 'Create account'}</button>
        <p className="muted">Already a member? <Link to="/login" className="textbtn">Sign in</Link></p>
      </form>
    </div>
  );
}

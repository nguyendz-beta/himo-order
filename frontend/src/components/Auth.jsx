import React, { useEffect, useMemo, useState } from 'react';
import { api, setToken } from '../api.js';
import { MIN_PASSWORD } from '../utils.js';
import himoLogo from '../assets/himo-logo.png';

const CODE_SENT = 'Nếu email này đã đăng ký, mã gồm 6 số đã được gửi. Hãy kiểm tra cả mục Spam.';

function PasswordInput({ id, name, icon = 'fa-lock', value, onChange, placeholder, autoComplete, visible, onToggle }) {
  return (
    <div className="auth-input">
      <i className={`fas ${icon}`} />
      <input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder}
      />
      <button type="button" className="eye" aria-label="Hiện/ẩn mật khẩu" onClick={onToggle}>
        <i className={`far ${visible ? 'fa-eye-slash' : 'fa-eye'}`} />
      </button>
    </div>
  );
}

function AuthMessage({ message }) {
  if (!message?.text) return <div className="auth-msg" />;
  return <div className={`auth-msg ${message.kind || 'err'}`}>{message.text}</div>;
}

function PasswordMeter({ value }) {
  const score = useMemo(() => {
    if (!value) return 0;
    const groups = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((rule) => rule.test(value)).length;
    if (value.length < MIN_PASSWORD) return Math.min(groups, 2) || 1;
    return Math.min(4, Math.max(2, groups));
  }, [value]);
  const label = !value ? '' : score <= 1 ? 'Mật khẩu yếu' : score === 2 ? 'Mật khẩu trung bình' : score === 3 ? 'Mật khẩu khá' : 'Mật khẩu mạnh';
  return value ? (
    <>
      <div className="pw-meter" data-score={score}><span /><span /><span /><span /></div>
      <div className="pw-meter-text">{label}</div>
    </>
  ) : null;
}

export default function Auth({ onAuthenticated, theme = 'dark', onToggleTheme }) {
  const [view, setView] = useState('login');
  const [message, setMessage] = useState({ text: '', kind: 'err' });
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState({ login: false, register: false, reset: false });
  const [login, setLogin] = useState({ username: '', password: '' });
  const [register, setRegister] = useState({ name: '', email: '', phone: '', password: '', password2: '' });
  const [forgot, setForgot] = useState({ identifier: '', code: '', password: '', password2: '' });
  const [resetToken, setResetToken] = useState('');
  const [resend, setResend] = useState(0);

  useEffect(() => {
    if (!resend) return undefined;
    const timer = window.setInterval(() => setResend((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resend]);

  const go = (nextView, nextMessage = { text: '', kind: 'err' }) => {
    setView(nextView);
    setMessage(nextMessage);
  };

  const submit = async (handler) => {
    setBusy(true);
    setMessage({ text: '', kind: 'err' });
    try {
      await handler();
    } catch (error) {
      setMessage({ text: error.message || 'Có lỗi xảy ra', kind: 'err' });
    } finally {
      setBusy(false);
    }
  };

  const loginSubmit = (event) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const domUser = (formEl.elements.namedItem('username')?.value ?? login.username).trim();
    const domPass = formEl.elements.namedItem('password')?.value ?? login.password;
    submit(async () => {
      if (!domUser || !domPass) throw new Error('Nhập email hoặc số điện thoại và mật khẩu');
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(domUser);
      const isPhone = /^[\d\s.+()-]{8,15}$/.test(domUser);
      if (!isEmail && !isPhone) throw new Error('Chỉ cho phép đăng nhập bằng Email (Gmail) hoặc số điện thoại');
      const result = await api('POST', '/api/auth/login', { username: domUser, password: domPass });
      setToken(result.data.token);
      await onAuthenticated(result.data.user);
    });
  };

  const registerSubmit = (event) => {
    event.preventDefault();
    submit(async () => {
      if (register.password.length < MIN_PASSWORD) throw new Error(`Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
      if (register.password !== register.password2) throw new Error('Hai mật khẩu không giống nhau');
      const email = register.email.trim();
      if (!register.name.trim() || !email) throw new Error('Nhập họ tên và email');
      await api('POST', '/api/auth/register', {
        full_name: register.name.trim(),
        email,
        phone: register.phone.trim() || undefined,
        password: register.password,
      });
      setLogin({ username: email, password: '' });
      setRegister({ name: '', email: '', phone: '', password: '', password2: '' });
      go('login', { text: 'Đã gửi đăng ký. Chủ shop sẽ duyệt tài khoản của bạn, sau đó bạn có thể đăng nhập.', kind: 'ok' });
    });
  };

  const forgotSubmit = (event) => {
    event.preventDefault();
    submit(async () => {
      if (!forgot.identifier.trim()) throw new Error('Nhập email đã đăng ký');
      const result = await api('POST', '/api/auth/forgot', { identifier: forgot.identifier.trim() });
      setForgot((current) => ({ ...current, code: '' }));
      setResend(60);
      go('forgot2', { text: `${CODE_SENT}${result?.data?.delivery === 'console' ? ' ⚠ Máy chủ chưa cấu hình gửi email; người quản trị xem mã ở cửa sổ server.' : ''}`, kind: 'ok' });
    });
  };

  const verifySubmit = (event) => {
    event.preventDefault();
    submit(async () => {
      if (!/^\d{6}$/.test(forgot.code)) throw new Error('Mã gồm 6 chữ số');
      const result = await api('POST', '/api/auth/verify-code', { identifier: forgot.identifier.trim(), code: forgot.code });
      setResetToken(result.data.reset_token);
      go('forgot3', { text: 'Mã chính xác.', kind: 'ok' });
    });
  };

  const resetSubmit = (event) => {
    event.preventDefault();
    submit(async () => {
      if (forgot.password.length < MIN_PASSWORD) throw new Error(`Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
      if (forgot.password !== forgot.password2) throw new Error('Hai mật khẩu không giống nhau');
      await api('POST', '/api/auth/reset', { reset_token: resetToken, new_password: forgot.password });
      setLogin({ username: forgot.identifier, password: '' });
      setForgot({ identifier: '', code: '', password: '', password2: '' });
      setResetToken('');
      go('login', { text: 'Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.', kind: 'ok' });
    });
  };

  const resendCode = () => {
    if (resend) return;
    submit(async () => {
      const result = await api('POST', '/api/auth/forgot', { identifier: forgot.identifier.trim() });
      setResend(60);
      go('forgot2', { text: `Đã gửi lại mã mới (mã cũ không còn dùng được).${result?.data?.delivery === 'console' ? ' ⚠ Mã hiển thị ở cửa sổ server.' : ''}`, kind: 'ok' });
    });
  };

  const isLight = theme === 'light';
  return (
    <div className="login-overlay show">
      {onToggleTheme && (
        <button
          type="button"
          className="auth-theme-toggle"
          title={isLight ? 'Chuyển sang chế độ tối' : 'Chuyển sang chế độ sáng'}
          onClick={onToggleTheme}
        >
          <i className={`fas ${isLight ? 'fa-moon' : 'fa-sun'}`} />
          <span>{isLight ? 'Chế độ tối' : 'Chế độ sáng'}</span>
        </button>
      )}
      <div className="auth-card">
        <button type="button" className="auth-logo-btn" title="Tải lại trang đầu" onClick={() => window.location.assign('/')}>
          <img src={himoLogo} alt="HIMO Order" className="auth-logo-img" />
        </button>
        <div className="auth-badge">HIMO MANAGEMENT</div>

        {view === 'login' && (
          <section>
            <h1 className="auth-title">Đăng nhập</h1>
            <p className="auth-sub">Nhập email hoặc số điện thoại để tiếp tục</p>
            <form onSubmit={loginSubmit} noValidate>
              <div className="auth-field"><label htmlFor="login-user">Email (Gmail) hoặc số điện thoại</label>
                <div className="auth-input"><i className="fas fa-user" /><input id="login-user" name="username" value={login.username} onChange={(event) => setLogin({ ...login, username: event.target.value })} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="ten@gmail.com hoặc 09xx xxx xxx" /></div>
              </div>
              <div className="auth-field"><label htmlFor="login-pass">Mật khẩu <button type="button" className="auth-link small" onClick={() => go('forgot1')}>Quên mật khẩu?</button></label>
                <PasswordInput id="login-pass" name="password" value={login.password} onChange={(password) => setLogin({ ...login, password })} autoComplete="current-password" placeholder="••••••••" visible={show.login} onToggle={() => setShow({ ...show, login: !show.login })} />
              </div>
              <AuthMessage message={message} />
              <button className="auth-btn" type="submit" disabled={busy}><i className="fas fa-right-to-bracket" />{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
            </form>
            <div className="auth-foot">Bạn chưa có tài khoản? <button type="button" className="auth-link" onClick={() => go('register')}>Đăng ký ngay</button></div>
          </section>
        )}

        {view === 'register' && (
          <section>
            <h1 className="auth-title">Đăng ký</h1>
            <p className="auth-sub">Tài khoản mới là nhân viên và cần chủ shop duyệt trước khi dùng</p>
            <form onSubmit={registerSubmit} noValidate>
              <div className="auth-field"><label>Họ và tên</label><div className="auth-input"><i className="fas fa-id-card" /><input value={register.name} onChange={(event) => setRegister({ ...register, name: event.target.value })} autoComplete="name" placeholder="Nguyễn Văn A" /></div></div>
              <div className="auth-field"><label>Email</label><div className="auth-input"><i className="fas fa-envelope" /><input type="email" value={register.email} onChange={(event) => setRegister({ ...register, email: event.target.value })} autoComplete="email" placeholder="ten@gmail.com" /></div></div>
              <div className="auth-field"><label>Số điện thoại (không bắt buộc)</label><div className="auth-input"><i className="fas fa-phone" /><input type="tel" value={register.phone} onChange={(event) => setRegister({ ...register, phone: event.target.value })} autoComplete="tel" placeholder="09xx xxx xxx" /></div></div>
              <div className="auth-field"><label>Mật khẩu</label><PasswordInput value={register.password} onChange={(password) => setRegister({ ...register, password })} autoComplete="new-password" placeholder="Tối thiểu 8 ký tự" visible={show.register} onToggle={() => setShow({ ...show, register: !show.register })} /><PasswordMeter value={register.password} /></div>
              <div className="auth-field"><label>Nhập lại mật khẩu</label><div className="auth-input"><i className="fas fa-lock" /><input type="password" value={register.password2} onChange={(event) => setRegister({ ...register, password2: event.target.value })} autoComplete="new-password" placeholder="••••••••" /></div></div>
              <AuthMessage message={message} />
              <button className="auth-btn" type="submit" disabled={busy}><i className="fas fa-user-plus" />Gửi đăng ký</button>
            </form>
            <div className="auth-foot">Đã có tài khoản? <button type="button" className="auth-link" onClick={() => go('login')}>Đăng nhập</button></div>
          </section>
        )}

        {view === 'forgot1' && (
          <section>
            <h1 className="auth-title">Quên mật khẩu</h1>
            <p className="auth-sub">Nhập email đã đăng ký, chúng tôi sẽ gửi mã 6 số về hộp thư của bạn</p>
            <form onSubmit={forgotSubmit} noValidate>
              <div className="auth-field"><label>Email đã đăng ký</label><div className="auth-input"><i className="fas fa-envelope" /><input value={forgot.identifier} onChange={(event) => setForgot({ ...forgot, identifier: event.target.value })} autoComplete="email" placeholder="ten@gmail.com" /></div></div>
              <AuthMessage message={message} />
              <button className="auth-btn" type="submit" disabled={busy}><i className="fas fa-paper-plane" />Gửi mã xác nhận</button>
            </form>
            <div className="auth-foot"><button type="button" className="auth-link" onClick={() => go('login')}>← Quay lại đăng nhập</button></div>
          </section>
        )}

        {view === 'forgot2' && (
          <section>
            <h1 className="auth-title">Nhập mã xác nhận</h1>
            <p className="auth-sub">Mã gồm 6 số đã gửi tới email của bạn, có hiệu lực 10 phút</p>
            <form onSubmit={verifySubmit} noValidate>
              <div className="auth-field"><label>Mã xác nhận</label><div className="auth-input"><i className="fas fa-key" /><input className="code-input" inputMode="numeric" maxLength="6" value={forgot.code} onChange={(event) => setForgot({ ...forgot, code: event.target.value.replace(/\D/g, '').slice(0, 6) })} autoComplete="one-time-code" placeholder="••••••" /></div></div>
              <AuthMessage message={message} />
              <button className="auth-btn" type="submit" disabled={busy}><i className="fas fa-check" />Xác nhận mã</button>
            </form>
            <div className="auth-foot"><button type="button" className="auth-link" disabled={resend > 0 || busy} onClick={resendCode}>{resend > 0 ? `Gửi lại mã (${resend}s)` : 'Gửi lại mã'}</button> · <button type="button" className="auth-link" onClick={() => go('login')}>Quay lại</button></div>
          </section>
        )}

        {view === 'forgot3' && (
          <section>
            <h1 className="auth-title">Đặt mật khẩu mới</h1>
            <p className="auth-sub">Mã đã đúng. Hãy nhập mật khẩu mới cho tài khoản của bạn</p>
            <form onSubmit={resetSubmit} noValidate>
              <div className="auth-field"><label>Mật khẩu mới</label><PasswordInput value={forgot.password} onChange={(password) => setForgot({ ...forgot, password })} autoComplete="new-password" placeholder="Tối thiểu 8 ký tự" visible={show.reset} onToggle={() => setShow({ ...show, reset: !show.reset })} /><PasswordMeter value={forgot.password} /></div>
              <div className="auth-field"><label>Nhập lại mật khẩu mới</label><div className="auth-input"><i className="fas fa-lock" /><input type="password" value={forgot.password2} onChange={(event) => setForgot({ ...forgot, password2: event.target.value })} autoComplete="new-password" placeholder="••••••••" /></div></div>
              <AuthMessage message={message} />
              <button className="auth-btn" type="submit" disabled={busy}><i className="fas fa-shield-halved" />Đổi mật khẩu</button>
            </form>
          </section>
        )}
      </div>
    </div>
  );
}

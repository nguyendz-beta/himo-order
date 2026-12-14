import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const MAX_SESSIONS = 15;
const MAX_MESSAGES_PER_SESSION = 40;

const OWNER_PROMPTS = [
  'Tháng này doanh thu và lợi nhuận bao nhiêu?',
  'Đơn nào chưa nhập giá vốn?',
  'Đơn nào có thể rút quỹ ngay?',
  'Khách VIP nào lâu chưa quay lại?',
];

const STAFF_PROMPTS = [
  'Đơn nào đang chờ tạo vận đơn?',
  'Đơn nào khách còn thiếu tiền?',
  'Khách nào lâu chưa quay lại?',
];

function storageKey(userId) {
  return `himo_ai_sessions_u_${userId || 'guest'}`;
}

function loadSessions(userId) {
  if (!userId) return [];
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SESSIONS) : [];
  } catch {
    return [];
  }
}

function saveSessions(userId, sessions) {
  if (!userId) return;
  try {
    const trimmed = sessions.slice(0, MAX_SESSIONS);
    if (trimmed.length) window.localStorage.setItem(storageKey(userId), JSON.stringify(trimmed));
    else window.localStorage.removeItem(storageKey(userId));
  } catch { /* ignore storage quota errors */ }
}

function fmtShortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return d.toISOString().slice(5, 16).replace('T', ' ');
  }
}

export default function AIAssistant({ isOwner, user, open, setOpen }) {
  const [showHistory, setShowHistory] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [sessions, setSessions] = useState(() => loadSessions(user?.id));
  const [activeId, setActiveId] = useState(() => loadSessions(user?.id)[0]?.id || null);
  const endRef = useRef(null);

  useEffect(() => {
    const loaded = loadSessions(user?.id);
    setSessions(loaded);
    setActiveId(loaded[0]?.id || null);
    setShowHistory(false);
  }, [user?.id]);

  useEffect(() => {
    saveSessions(user?.id, sessions);
  }, [sessions, user?.id]);

  const activeSession = sessions.find((s) => s.id === activeId) || null;
  const messages = activeSession?.messages || [];

  useEffect(() => {
    if (open && !showHistory) endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, open, showHistory, busy]);

  const startNewChat = () => {
    setActiveId(null);
    setShowHistory(false);
    setInput('');
  };

  const openSession = (id) => {
    setActiveId(id);
    setShowHistory(false);
  };

  const deleteSession = (id, event) => {
    event.stopPropagation();
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const clearAllHistory = () => {
    setSessions([]);
    setActiveId(null);
    setShowHistory(false);
  };

  const send = async (text) => {
    const question = (text ?? input).trim();
    if (!question || busy) return;

    const now = new Date().toISOString();
    const sessionId = activeSession ? activeSession.id : `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const prevMessages = activeSession?.messages || [];
    const userMsg = { role: 'user', text: question };
    const withUser = [...prevMessages, userMsg].slice(-MAX_MESSAGES_PER_SESSION);

    const upsertSession = (msgs) => {
      setSessions((prev) => {
        const existing = prev.find((s) => s.id === sessionId);
        const updated = {
          id: sessionId,
          title: existing?.title || question.slice(0, 64),
          updatedAt: now,
          messages: msgs,
        };
        return [updated, ...prev.filter((s) => s.id !== sessionId)].slice(0, MAX_SESSIONS);
      });
    };

    setActiveId(sessionId);
    setShowHistory(false);
    upsertSession(withUser);
    setInput('');
    setBusy(true);

    try {
      const res = await api('POST', '/api/ai/ask', {
        question,
        history: prevMessages.slice(-6),
      });
      upsertSession([...withUser, { role: 'ai', text: res.data.answer }].slice(-MAX_MESSAGES_PER_SESSION));
    } catch (err) {
      upsertSession([...withUser, { role: 'error', text: err.message || 'Không gọi được trợ lý AI' }].slice(-MAX_MESSAGES_PER_SESSION));
    } finally {
      setBusy(false);
    }
  };

  const prompts = isOwner ? OWNER_PROMPTS : STAFF_PROMPTS;

  return (
    <>
      <button
        type="button"
        className={`ai-fab${open ? ' open' : ''}`}
        title="Trợ lý AI HIMO"
        aria-label="Mở trợ lý AI HIMO"
        onClick={() => setOpen((v) => !v)}
      >
        <i className={`fas ${open ? 'fa-xmark' : 'fa-wand-magic-sparkles'}`} />
        <span>{open ? 'Đóng AI' : 'Trợ lý AI'}</span>
      </button>

      {open && (
        <div className="ai-panel" role="dialog" aria-label="Trợ lý AI HIMO">
          <div className="ai-panel-head">
            <div className="ai-panel-title">
              <div className="ai-badge-icon"><i className="fas fa-wand-magic-sparkles" /></div>
              <div>
                <strong>Trợ lý AI HIMO</strong>
                <span>{showHistory ? `Lịch sử (${sessions.length}/${MAX_SESSIONS} cuộc)` : `Chỉ đọc số liệu thật · ${isOwner ? 'Chủ shop' : 'Nhân viên'}`}</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className={`icon-btn${showHistory ? ' active' : ''}`}
                type="button"
                title={`Lịch sử chat (${sessions.length}/${MAX_SESSIONS})`}
                onClick={() => setShowHistory((v) => !v)}
              >
                <i className="fas fa-clock-rotate-left" />
              </button>
              <button className="icon-btn" type="button" title="Cuộc trò chuyện mới" onClick={startNewChat}>
                <i className="fas fa-plus" />
              </button>
              <button className="icon-btn" type="button" title="Đóng" onClick={() => setOpen(false)}>
                <i className="fas fa-xmark" />
              </button>
            </div>
          </div>

          <div className="ai-panel-body">
            {showHistory ? (
              <div className="ai-history">
                <div className="ai-history-bar">
                  <span>15 cuộc trò chuyện gần nhất</span>
                  {sessions.length > 0 && (
                    <button type="button" className="ai-history-clear" onClick={clearAllHistory}>
                      Xóa tất cả
                    </button>
                  )}
                </div>
                {sessions.length === 0 ? (
                  <div className="empty-note" style={{ padding: '28px 12px' }}>Chưa có lịch sử trò chuyện nào.</div>
                ) : (
                  <div className="ai-history-list">
                    {sessions.map((s) => (
                      <div
                        key={s.id}
                        role="button"
                        tabIndex={0}
                        className={`ai-history-item${s.id === activeId ? ' active' : ''}`}
                        onClick={() => openSession(s.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter') openSession(s.id); }}
                      >
                        <div className="ai-history-info">
                          <div className="ai-history-title">{s.title}</div>
                          <div className="ai-history-meta">{fmtShortTime(s.updatedAt)} · {s.messages.length} tin nhắn</div>
                        </div>
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="Xóa cuộc trò chuyện này"
                          onClick={(e) => deleteSession(s.id, e)}
                        >
                          <i className="fas fa-trash" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : messages.length === 0 ? (
              <div className="ai-empty">
                <p>Chào <strong>{user?.full_name || user?.username}</strong>! Bạn muốn tra nhanh số liệu gì của HIMO?</p>
                <div className="ai-chips">
                  {prompts.map((p) => (
                    <button key={p} type="button" className="ai-chip" onClick={() => send(p)}>
                      <i className="fas fa-sparkles" />{p}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="ai-messages">
                {messages.map((m, idx) => (
                  <div key={idx} className={`ai-msg ${m.role}`}>
                    <div className="ai-msg-bubble">{m.text}</div>
                  </div>
                ))}
                {busy && (
                  <div className="ai-msg ai">
                    <div className="ai-msg-bubble muted"><i className="fas fa-spinner fa-spin" style={{ marginRight: 8 }} />Đang phân tích số liệu…</div>
                  </div>
                )}
                <div ref={endRef} />
              </div>
            )}
          </div>

          <form
            className="ai-panel-foot"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Hỏi về đơn hàng, doanh thu, khách hàng..."
              disabled={busy}
            />
            <button className="btn btn-gold btn-sm" type="submit" disabled={busy || !input.trim()}>
              <i className="fas fa-paper-plane" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}

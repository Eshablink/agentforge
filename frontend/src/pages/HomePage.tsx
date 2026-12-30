import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";

import { Icon } from "../components/Icon";
import { apiClient, setAccessToken } from "../services/api/client";
import type {
  AgentChatResponse,
  AppInfo,
  ConversationSummary,
  DocumentSummary,
  SessionResponse,
  SourceReference,
  StreamEventData,
  StreamEventName,
} from "../types/app";

type Props = { apiUrl: string; appInfo: AppInfo };

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "recently";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

function documentStatus(status: string): "ready" | "processing" | "error" {
  const normalized = status.toLowerCase();
  if (["ready", "completed", "success", "processed"].includes(normalized)) return "ready";
  if (["failed", "error", "rejected"].includes(normalized)) return "error";
  return "processing";
}

function answerLabel(kind: AgentChatResponse["answer_kind"]): string {
  switch (kind) {
    case "RAG_GROUNDED":
      return "Grounded answer";
    case "TOOL_DERIVED":
      return "Tool-assisted";
    case "DIRECT":
      return "Direct answer";
    default:
      return "Needs more evidence";
  }
}

function shortId(value: string): string {
  return value.slice(0, 8);
}

function runtimeStage(busy: boolean, activeTool: string | null, events: AgentChatResponse["events"]): { label: string; detail: string } {
  if (!busy) return { label: "Run complete", detail: "Outcome returned with bounded execution" };
  if (activeTool) return { label: "Executing tool", detail: activeTool };
  const last = events[events.length - 1];
  if (last?.event === "retrieval") return { label: "Grounding", detail: last.detail || "Searching owned evidence" };
  if (last?.event === "tool_result") return { label: "Verifying", detail: "Tool result received" };
  if (last?.event === "token") return { label: "Synthesizing", detail: "Streaming the final response" };
  return { label: "Understanding", detail: "Preparing the next bounded action" };
}

export function HomePage({ apiUrl, appInfo }: Props) {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [registerMode, setRegisterMode] = useState(false);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversation, setActiveConversation] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [answer, setAnswer] = useState<AgentChatResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeView, setActiveView] = useState<"workspace" | "knowledge" | "settings">("workspace");
  const [documentsOpen, setDocumentsOpen] = useState(true);
  const [activityOpen, setActivityOpen] = useState(false);
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [selectedCommandIndex, setSelectedCommandIndex] = useState(0);
  const commandInputRef = useRef<HTMLInputElement | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return (localStorage.getItem("agentforge-theme") as "dark" | "light") || "dark";
    } catch {
      return "dark";
    }
  });

  const abortRef = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("agentforge-theme", theme);
    } catch {
      // Ignore storage failures; the theme still applies to this session.
    }
  }, [theme]);

  useEffect(() => {
    if (session) void refreshData();
  }, [session]);

  useEffect(() => {
    function handleShortcut(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setCommandOpen(false);
        return;
      }
      if (!session || (!event.metaKey && !event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      setCommandQuery("");
      setCommandOpen(true);
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [session]);

  useEffect(() => {
    if (!commandOpen) return;
    const frame = window.requestAnimationFrame(() => commandInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [commandOpen]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: busy ? "auto" : "smooth" });
  }, [answer?.answer, busy]);

  async function refreshData() {
    try {
      const [docs, chats] = await Promise.all([apiClient.listDocuments(), apiClient.listConversations()]);
      setDocuments(docs);
      setConversations(chats);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (registerMode) await apiClient.register(email.trim(), password);
      const loggedIn = await apiClient.login(email.trim(), password);
      setAccessToken(loggedIn.access_token);
      setSession(loggedIn);
      setPassword("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      setError("Files must be 10 MB or smaller.");
      event.target.value = "";
      return;
    }

    setUploading(true);
    setError(null);
    try {
      await apiClient.uploadDocument(file);
      await refreshData();
      event.target.value = "";
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function createConversation() {
    setError(null);
    try {
      const conversation = await apiClient.createConversation("New conversation");
      setActiveConversation(conversation.id);
      setConversations((prev) => [conversation, ...prev.filter((item) => item.id !== conversation.id)]);
      setAnswer(null);
      setPendingQuestion(null);
      setActivityOpen(false);
      setCopiedAnswer(false);
      setSidebarOpen(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function openConversation(id: string) {
    setActiveConversation(id);
    setAnswer(null);
    setPendingQuestion(null);
    setError(null);
    setActivityOpen(false);
    setCopiedAnswer(false);
    setCommandOpen(false);
    setCommandQuery("");
    setSidebarOpen(false);
    try {
      const conversation = await apiClient.getConversation(id);
      setConversations((prev) => [conversation, ...prev.filter((item) => item.id !== id)]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function deleteConversation(id: string) {
    if (!window.confirm("Delete this conversation? This cannot be undone.")) return;
    try {
      await apiClient.deleteConversation(id);
      setConversations((prev) => prev.filter((item) => item.id !== id));
      if (activeConversation === id) {
        setActiveConversation(null);
        setAnswer(null);
        setPendingQuestion(null);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim() || busy) return;

    const prompt = question.trim();
    const current = ++generation.current;

    setQuestion("");
    setPendingQuestion(prompt);
    setBusy(true);
    setError(null);
    setActiveTool(null);
    setActivityOpen(false);
    setCopiedAnswer(false);
    setCommandOpen(false);
    setCommandQuery("");

    const controller = new AbortController();
    abortRef.current = controller;

    let conversationAtStart = activeConversation;
    let tokenText = "";
    let completed = false;
    let returnedConversationId: string | null = conversationAtStart;

    try {
      if (!conversationAtStart) {
        const conversation = await apiClient.createConversation(
          prompt.length > 46 ? prompt.slice(0, 46) + "…" : prompt,
        );
        conversationAtStart = conversation.id;
        returnedConversationId = conversation.id;
        setActiveConversation(conversation.id);
        setConversations((prev) => [
          conversation,
          ...prev.filter((item) => item.id !== conversation.id),
        ]);
      }

      setAnswer({
        answer: "",
        answer_kind: "INSUFFICIENT_EVIDENCE",
        sources: [],
        tools_used: [],
        events: [],
        conversation_id: conversationAtStart,
      });

    const onEvent = (eventName: StreamEventName, data: StreamEventData) => {
      if (generation.current !== current || controller.signal.aborted) return;

      if (eventName === "token") {
        tokenText += data.text ?? "";
        setAnswer((old) => (old ? { ...old, answer: tokenText } : old));
      } else if (eventName === "tool_start") {
        setActiveTool(data.tool ?? "tool");
        setAnswer((old) => (old ? {
          ...old,
          events: [...old.events, { event: "tool_start", tool: data.tool }],
        } : old));
      } else if (eventName === "tool_result") {
        setActiveTool(null);
        setAnswer((old) => (old ? {
          ...old,
          events: [...old.events, {
            event: "tool_result",
            tool: data.tool,
            detail: data.status === "success" ? "completed" : "failed",
          }],
        } : old));
      } else if (eventName === "retrieval") {
        setAnswer((old) => (old ? {
          ...old,
          events: [...old.events, { event: "retrieval", detail: String(data.count ?? 0) + " evidence results" }],
        } : old));
      } else if (eventName === "message_end") {
        completed = true;
        returnedConversationId = data.conversation_id ?? conversationAtStart;
        if (returnedConversationId && returnedConversationId !== activeConversation) {
          setActiveConversation(returnedConversationId);
        }
        setAnswer((old) => (old ? {
          ...old,
          answer: tokenText,
          answer_kind: data.answer_kind ?? "INSUFFICIENT_EVIDENCE",
          sources: data.sources ?? [],
          tools_used: data.tools_used ?? [],
          conversation_id: returnedConversationId,
        } : old));
      } else if (eventName === "error") {
        setError(data.message ?? "The response could not be completed.");
      }
    };

      await apiClient.streamAgentChat(prompt, conversationAtStart ?? undefined, onEvent, controller.signal);
      if (generation.current !== current || controller.signal.aborted) return;

      if (!completed) {
        setError("The stream ended before the answer completed.");
        return;
      }

      if (returnedConversationId) {
        const updated = await apiClient.getConversation(returnedConversationId);
        if (generation.current !== current) return;
        setConversations((prev) => [updated, ...prev.filter((item) => item.id !== updated.id)]);
        setActiveConversation(returnedConversationId);
      }

      setPendingQuestion(null);
      await refreshData();
    } catch (err) {
      if (generation.current === current && !controller.signal.aborted) {
        setError((err as Error).message);
      }
    } finally {
      if (generation.current === current) {
        abortRef.current = null;
        setActiveTool(null);
        setBusy(false);
      }
    }
  }

  function cancelStream() {
    generation.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setActiveTool(null);
    setPendingQuestion(null);
  }

  async function copyAnswer() {
    const value = answer?.answer?.trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedAnswer(true);
      window.setTimeout(() => setCopiedAnswer(false), 1600);
    } catch {
      setCopiedAnswer(false);
    }
  }

  async function logout() {
    cancelStream();
    try {
      await apiClient.logout();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAccessToken(null);
      setSession(null);
      setDocuments([]);
      setConversations([]);
      setActiveConversation(null);
      setAnswer(null);
    }
  }

  const activeThread = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversation) ?? null,
    [activeConversation, conversations],
  );

  const documentCountLabel = documents.length === 1 ? "document" : "documents";
  const conversationCountLabel = conversations.length === 1 ? "conversation" : "conversations";

  const commandItems = [
    {
      id: "new",
      label: "New conversation",
      description: "Start a clean task in a new thread",
      icon: "plus",
      action: () => { void createConversation(); },
    },
    {
      id: "focus",
      label: "Focus composer",
      description: "Jump straight to the task input",
      icon: "search",
      action: () => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus(),
    },
    {
      id: "knowledge",
      label: "Open knowledge base",
      description: documents.length + " indexed " + documentCountLabel,
      icon: "file",
      action: () => { setDocumentsOpen(true); setActiveView("knowledge"); },
    },
    {
      id: "theme",
      label: theme === "dark" ? "Switch to light mode" : "Switch to dark mode",
      description: "Change the workspace appearance",
      icon: theme === "dark" ? "sun" : "moon",
      action: () => setTheme(theme === "dark" ? "light" : "dark"),
    },
    {
      id: "logout",
      label: "Sign out",
      description: "End this secure workspace session",
      icon: "logout",
      action: () => { void logout(); },
    },
  ] as const;

  const normalizedCommandQuery = commandQuery.trim().toLowerCase();
  const filteredCommandItems = normalizedCommandQuery
    ? commandItems.filter((item) => (item.label + " " + item.description).toLowerCase().includes(normalizedCommandQuery))
    : commandItems;

  useEffect(() => {
    setSelectedCommandIndex(0);
  }, [commandQuery, commandOpen]);

  function runCommandItem(item: (typeof commandItems)[number]) {
    setCommandOpen(false);
    setCommandQuery("");
    setSelectedCommandIndex(0);
    item.action();
  }

  function handleCommandKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!filteredCommandItems.length) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedCommandIndex((index) => (index + 1) % filteredCommandItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedCommandIndex((index) => (index - 1 + filteredCommandItems.length) % filteredCommandItems.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      runCommandItem(filteredCommandItems[selectedCommandIndex]);
    }
  }

  function usePromptSuggestion(prompt: string) {
    setQuestion(prompt);
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
    });
  }

  if (!session) {
    return (
      <main className="auth-shell">
        <section className="auth-visual" aria-label="AgentForge product overview">
          <div className="ambient ambient-one" />
          <div className="ambient ambient-two" />
          <div className="brand-lockup">
            <div className="brand-mark"><Icon name="spark" /></div>
            <span>AgentForge</span>
          </div>
          <div className="auth-copy">
            <span className="eyebrow">AGENTIC AI WORKSPACE</span>
            <h1>Turn documents into <em>decisions.</em></h1>
            <p>
              A secure full-stack AI workspace for grounded answers, validated tools and streaming agent workflows.
            </p>
          </div>
          <div className="capability-grid">
            <div className="capability-card">
              <span className="capability-icon"><Icon name="file" /></span>
              <strong>Grounded RAG</strong>
              <span>Answers backed by your indexed evidence.</span>
            </div>
            <div className="capability-card">
              <span className="capability-icon"><Icon name="wand" /></span>
              <strong>Safe tools</strong>
              <span>Typed, allowlisted actions with bounded execution.</span>
            </div>
            <div className="capability-card capability-wide">
              <span className="capability-icon"><Icon name="bot" /></span>
              <div>
                <strong>Live agent streaming</strong>
                <span>See retrieval, tools and final-answer deltas as they happen.</span>
              </div>
              <span className="live-dot" aria-label="streaming capability available" />
            </div>
          </div>
          <div className="architecture-strip" aria-hidden="true">
            <span>React</span><i>→</i><span>FastAPI</span><i>→</i><span>Agent</span><i>→</i><span>RAG + Tools</span>
          </div>
        </section>

        <section className="auth-panel">
          <div className="auth-panel-inner">
            <div className="auth-topline">
              <span><span className="status-dot" /> Secure workspace</span>
              <button
                className="icon-button"
                type="button"
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              >
                <Icon name={theme === "dark" ? "sun" : "moon"} />
              </button>
            </div>
            <div className="auth-heading">
              <span className="mobile-brand"><Icon name="spark" /> AgentForge</span>
              <h2>{registerMode ? "Create your workspace" : "Welcome back"}</h2>
              <p>{registerMode ? "Start building with your documents and agent tools." : "Sign in to continue to your AI workspace."}</p>
            </div>
            <form onSubmit={handleAuth} className="auth-form">
              <label>
                <span>Email address</span>
                <div className="input-wrap">
                  <Icon name="user" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </div>
              </label>
              <label>
                <span>Password</span>
                <div className="input-wrap">
                  <Icon name="settings" />
                  <input
                    type="password"
                    required
                    minLength={12}
                    autoComplete={registerMode ? "new-password" : "current-password"}
                    placeholder="12+ characters"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </div>
              </label>
              {error && <div className="inline-error" role="alert"><Icon name="close" />{error}</div>}
              <button className="primary-action auth-submit" disabled={busy}>
                {busy ? "Authenticating…" : registerMode ? "Create account" : "Sign in"}
                {!busy && <Icon name="arrow" />}
              </button>
            </form>
            <div className="auth-switch">
              <span>{registerMode ? "Already have an account?" : "New to AgentForge?"}</span>
              <button type="button" onClick={() => { setRegisterMode((value) => !value); setError(null); }}>
                {registerMode ? "Sign in" : "Create an account"}
              </button>
            </div>
            <p className="auth-footnote">Your session uses an opaque bearer token and is scoped to your account.</p>
            <p className="auth-footnote"><a href="https://eshablink.github.io/agentforge/" style={{ color: "var(--accent)", textDecoration: "underline" }}>Try the browser-only demo without signing in</a>. Local lexical retrieval only; no documents are sent to the backend.</p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <div className="app-grid" data-sidebar-open={sidebarOpen}>
        <aside className="sidebar">
          <div className="sidebar-head">
            <div className="brand-lockup compact">
              <div className="brand-mark"><Icon name="spark" /></div>
              <span>AgentForge</span>
            </div>
            <button
              type="button"
              className="mobile-close"
              aria-label="Close navigation"
              onClick={() => setSidebarOpen(false)}
            >
              <Icon name="close" />
            </button>
          </div>

          <button className="new-chat-button" type="button" onClick={() => void createConversation()}>
            <Icon name="plus" />
            <span>New conversation</span>
            <kbd>⌘ K</kbd>
          </button>

          <nav className="primary-nav" aria-label="Main navigation">
            <button type="button" className={"primary-nav-item " + (activeView === "workspace" ? "is-active" : "")} onClick={() => { setActiveView("workspace"); setSidebarOpen(false); }}><Icon name="bot" /><span>Workspace</span></button>
            <button type="button" className={"primary-nav-item " + (activeView === "knowledge" ? "is-active" : "")} onClick={() => { setActiveView("knowledge"); setDocumentsOpen(true); setSidebarOpen(false); }}><Icon name="file" /><span>Knowledge base</span><span className="nav-count">{documents.length}</span></button>
            <button type="button" className={"primary-nav-item " + (activeView === "settings" ? "is-active" : "")} onClick={() => { setActiveView("settings"); setSidebarOpen(false); }}><Icon name="settings" /><span>Settings</span></button>
          </nav>
          <div className="sidebar-section">
            <div className="section-label">
              <span>Conversations</span>
              <span className="section-count">{conversations.length}</span>
            </div>
            <div className="conversation-list">
              {conversations.length ? conversations.map((conversation) => (
                <div key={conversation.id} className={"conversation-row " + (conversation.id === activeConversation ? "active" : "")}>
                  <button type="button" className="conversation-button" onClick={() => void openConversation(conversation.id)}>
                    <span className="conversation-icon"><Icon name="bot" /></span>
                    <span className="conversation-copy">
                      <strong>{conversation.title || "Untitled conversation"}</strong>
                      <small>{conversation.updated_at ? formatDate(conversation.updated_at) : "new"}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="conversation-delete"
                    aria-label={"Delete " + (conversation.title || "conversation")}
                    onClick={(event) => { event.stopPropagation(); void deleteConversation(conversation.id); }}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              )) : (
                <div className="sidebar-empty">
                  <span><Icon name="spark" /></span>
                  <p>Your first conversation is one click away.</p>
                </div>
              )}
            </div>
          </div>

          <div className="sidebar-spacer" />

          <div className="sidebar-section documents-card">
            <button className="section-toggle" type="button" onClick={() => setDocumentsOpen((value) => !value)}>
              <span><Icon name="file" /> Knowledge base <span className="section-count">{documents.length}</span></span>
              <Icon name="chevron" />
            </button>
            {documentsOpen && (
              <>
                <label className="upload-dropzone">
                  <input
                    type="file"
                    accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                    onChange={handleUpload}
                    disabled={uploading}
                  />
                  <span className="upload-icon"><Icon name="upload" /></span>
                  <strong>{uploading ? "Indexing…" : "Add a document"}</strong>
                  <small>PDF, TXT or Markdown · up to 10 MB</small>
                </label>
                {documents.length > 0 && (
                  <div className="document-mini-list">
                    {documents.slice(0, 5).map((document) => {
                      const state = documentStatus(document.status);
                      return (
                        <div className="document-mini" key={document.id}>
                          <Icon name="file" />
                          <span>
                            <strong title={document.filename}>{document.filename}</strong>
                            <small>{document.chunk_count} chunks</small>
                          </span>
                          <span className={"status-pill " + state}>
                            {state === "ready" ? <Icon name="check" /> : <span className="status-dot" />}
                          </span>
                        </div>
                      );
                    })}
                    {documents.length > 5 && <small className="document-more">+ {documents.length - 5} more {documentCountLabel}</small>}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="account-card">
            <span className="avatar"><Icon name="user" /></span>
            <span className="account-copy"><strong>{session.user.email}</strong><small>Personal workspace</small></span>
            <button type="button" className="icon-button" aria-label="Sign out" onClick={() => void logout()}>
              <Icon name="logout" />
            </button>
          </div>
        </aside>

        <section className="workspace">
          <header className="topbar">
            <div className="topbar-left">
              <button className="mobile-menu-button" type="button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}>
                <Icon name="grid" />
              </button>
              <div>
                <span className="topbar-kicker">AGENTFORGE · OPERATOR WORKSPACE</span>
                <h1>{activeView === "knowledge" ? "Knowledge base" : activeView === "settings" ? "Settings" : activeThread?.title || (activeConversation ? "Conversation" : "New conversation")}</h1>
              </div>
            </div>
            <div className="topbar-actions">
              <button
                type="button"
                className="command-trigger"
                onClick={() => { setCommandQuery(""); setCommandOpen(true); }}
                aria-label="Open command palette"
              >
                <Icon name="search" />
                <span>Command</span>
                <kbd>⌘ K</kbd>
              </button>
              <div className="operator-state">
                <span className="operator-state-pulse" />
                <span>Operator online</span>
              </div>
              <div className="connection-pill"><span className="status-dot" /> Secure session</div>
              <button
                type="button"
                className="icon-button"
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              >
                <Icon name={theme === "dark" ? "sun" : "moon"} />
              </button>
            </div>
          </header>

          {commandOpen && (
            <div
              className="command-backdrop"
              role="presentation"
              onMouseDown={(event) => {
                if (event.currentTarget === event.target) setCommandOpen(false);
              }}
            >
              <section className="command-palette" role="dialog" aria-modal="true" aria-label="Command palette">
                <div className="command-search">
                  <Icon name="search" />
                  <input
                    ref={commandInputRef}
                    value={commandQuery}
                    onChange={(event) => setCommandQuery(event.target.value)}
                    onKeyDown={handleCommandKeyDown}
                    placeholder="Search actions…"
                    aria-label="Search actions"
                    role="combobox"
                    aria-expanded="true"
                    aria-controls="agentforge-command-list"
                    aria-activedescendant={filteredCommandItems[selectedCommandIndex] ? "command-option-" + filteredCommandItems[selectedCommandIndex].id : undefined}
                  />
                  <kbd>ESC</kbd>
                </div>
                <div className="command-list" id="agentforge-command-list" role="listbox">
                  {filteredCommandItems.length ? (
                    filteredCommandItems.map((item, index) => (
                      <button
                        key={item.id}
                        id={"command-option-" + item.id}
                        type="button"
                        className={"command-item " + (index === selectedCommandIndex ? "is-selected" : "")}
                        role="option"
                        aria-selected={index === selectedCommandIndex}
                        onMouseEnter={() => setSelectedCommandIndex(index)}
                        onClick={() => runCommandItem(item)}
                      >
                        <span className="command-item-icon"><Icon name={item.icon} /></span>
                        <span className="command-item-copy">
                          <strong>{item.label}</strong>
                          <small>{item.description}</small>
                        </span>
                        {item.id === "new" && <kbd>↵</kbd>}
                      </button>
                    ))
                  ) : (
                    <div className="command-empty">
                      <span><Icon name="search" /></span>
                      <strong>No matching actions</strong>
                      <small>Try “theme”, “knowledge”, or “composer”.</small>
                    </div>
                  )}
                </div>
                <div className="command-footer">
                  <span><kbd>↑↓</kbd> navigate</span>
                  <span><kbd>Enter</kbd> select</span>
                  <span><kbd>Esc</kbd> close</span>
                </div>
              </section>
            </div>
          )}
          <div className="workspace-scroll">
            {activeView === "settings" ? (
              <section className="knowledge-page settings-page" aria-labelledby="settings-title">
                <div className="knowledge-page-heading"><div><span className="eyebrow">PREFERENCES</span><h2 id="settings-title">Settings</h2><p>Manage the appearance of this workspace and review your current signed-in session.</p></div></div>
                <section className="settings-section">
                  <div className="settings-section-heading"><span className="overview-icon"><Icon name="sun" /></span><div><strong>Appearance</strong><p>Choose a comfortable workspace theme.</p></div></div>
                  <div className="settings-theme-options">
                    <button type="button" className={"settings-theme-option " + (theme === "dark" ? "is-selected" : "")} onClick={() => setTheme("dark")} aria-pressed={theme === "dark"}><span className="theme-preview theme-preview-dark"><i /><i /><i /></span><strong>Dark</strong><small>Low-light workspace</small></button>
                    <button type="button" className={"settings-theme-option " + (theme === "light" ? "is-selected" : "")} onClick={() => setTheme("light")} aria-pressed={theme === "light"}><span className="theme-preview theme-preview-light"><i /><i /><i /></span><strong>Light</strong><small>Bright workspace</small></button>
                  </div>
                </section>
                <section className="settings-section">
                  <div className="settings-section-heading"><span className="overview-icon overview-icon-cyan"><Icon name="user" /></span><div><strong>Account and session</strong><p>Current account identity and authentication state.</p></div></div>
                  <div className="settings-detail-row"><span>Email</span><strong>{session.user.email}</strong></div>
                  <div className="settings-detail-row"><span>Session expires</span><strong>{formatTime(session.expires_at)} · {formatDate(session.expires_at)}</strong></div>
                  <div className="settings-detail-row"><span>Authentication</span><strong className="settings-secure"><span className="status-dot" /> Authenticated session</strong></div>
                  <div className="settings-danger-zone"><div><strong>Sign out</strong><p>End this session on this device.</p></div><button type="button" className="secondary-action" onClick={() => void logout()}><Icon name="logout" /> Sign out</button></div>
                </section>
                <p className="knowledge-footnote"><Icon name="settings" /> Password resets, account deletion, and provider-key management are not exposed here because this API does not currently provide those operations.</p>
              </section>
            ) : activeView === "knowledge" ? (
              <section className="knowledge-page" aria-labelledby="knowledge-title">
                <div className="knowledge-page-heading"><div><span className="eyebrow">YOUR SOURCES</span><h2 id="knowledge-title">Knowledge base</h2><p>Manage the documents available to your account-scoped retrieval workflow.</p></div>
                  <label className="primary-action knowledge-upload"><Icon name="upload" /><span>{uploading ? "Indexing…" : "Upload document"}</span><input type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" onChange={handleUpload} disabled={uploading} /></label>
                </div>
                <div className="knowledge-summary"><div><span className="overview-icon"><Icon name="file" /></span><strong>{documents.length}</strong><span>Total documents</span></div><div><span className="overview-icon overview-icon-green"><Icon name="check" /></span><strong>{documents.filter((item) => documentStatus(item.status) === "ready").length}</strong><span>Ready for retrieval</span></div><div><span className="overview-icon overview-icon-cyan"><Icon name="wand" /></span><strong>{documents.filter((item) => documentStatus(item.status) === "processing").length}</strong><span>Processing</span></div></div>
                <div className="knowledge-table-wrap"><div className="knowledge-table-heading"><strong>Your documents</strong><span>Private to your account</span></div>
                  {documents.length ? <div className="knowledge-document-list">{documents.map((document) => { const state = documentStatus(document.status); return <article className="knowledge-document-row" key={document.id}><span className="knowledge-file-icon"><Icon name="file" /></span><span className="knowledge-document-copy"><strong title={document.filename}>{document.filename}</strong><small>{document.chunk_count} indexed chunks · Added {formatDate(document.created_at)}</small></span><span className={"status-pill " + state}>{state === "ready" ? <Icon name="check" /> : <span className="status-dot" />}{state === "ready" ? "Ready" : state === "error" ? "Failed" : "Processing"}</span></article>; })}</div> : <div className="knowledge-empty"><span className="knowledge-empty-icon"><Icon name="file" /></span><strong>Your knowledge base starts here</strong><p>Upload a PDF, TXT, or Markdown file to make its content available to your grounded conversations.</p></div>}
                </div><p className="knowledge-footnote"><Icon name="settings" /> Documents are retrieved through the authenticated, account-scoped API. Maximum upload size: 10 MB.</p>
              </section>
            ) : (
              <>
            <div className="operator-rail" aria-label="Agent runtime status">
              <span><strong>Context</strong>{documents.length} source{documents.length === 1 ? "" : "s"}</span>
              <span><strong>Memory</strong>{conversations.length} thread{conversations.length === 1 ? "" : "s"}</span>
              <span><strong>Execution</strong>bounded + verified</span>
            </div>
            <div className="chat-wrap">
              {!activeThread?.messages.length && !answer && !pendingQuestion ? (
                <section className="welcome-state">
                  <div className="welcome-orb"><Icon name="spark" /></div>
                  <div className="runtime-constellation" aria-label="Agent runtime flow">
                    <div className="runtime-constellation-track" aria-hidden="true"><span /><span /><span /></div>
                    <div className="runtime-constellation-node is-active"><strong>01</strong><span>Understand</span></div>
                    <div className="runtime-constellation-node"><strong>02</strong><span>Ground</span></div>
                    <div className="runtime-constellation-node"><strong>03</strong><span>Act</span></div>
                    <div className="runtime-constellation-node"><strong>04</strong><span>Verify</span></div>
                  </div>
                  <span className="eyebrow">YOUR AI WORKSPACE</span>
                  <h2>What should AgentForge take care of?</h2>
                  <p>Bring a task, a question, or a pile of documents. AgentForge grounds the request, uses permitted tools, and shows the evidence behind its work.</p>
                  <section className="workspace-overview" aria-label="Workspace overview">
                    <div className="overview-heading">
                      <span>Workspace overview</span>
                      <small>Live account data</small>
                    </div>
                    <div className="overview-grid">
                      <div className="overview-metric">
                        <span className="overview-icon"><Icon name="file" /></span>
                        <span className="overview-value">{documents.length}</span>
                        <span className="overview-label">Documents</span>
                        <small>{documents.filter((item) => documentStatus(item.status) === "ready").length} ready for retrieval</small>
                      </div>
                      <div className="overview-metric">
                        <span className="overview-icon overview-icon-cyan"><Icon name="bot" /></span>
                        <span className="overview-value">{conversations.length}</span>
                        <span className="overview-label">Conversations</span>
                        <small>Saved to your workspace</small>
                      </div>
                      <button className="overview-metric overview-action" type="button" onClick={() => { setActiveView("knowledge"); setDocumentsOpen(true); setSidebarOpen(false); }}>
                        <span className="overview-icon overview-icon-green"><Icon name="upload" /></span>
                        <span className="overview-value overview-action-value">Add files</span>
                        <span className="overview-label">Knowledge base</span>
                        <small>PDF, TXT, or Markdown</small>
                        <span className="overview-action-arrow"><Icon name="arrow" /></span>
                      </button>
                    </div>
                  </section>
                  <div className="prompt-suggestions">
                    {[
                      ["Summarize my latest document", "file"],
                      ["What can you help me calculate?", "wand"],
                      ["Find the key risks in my docs", "search"],
                    ].map(([label, icon]) => (
                      <button key={label} type="button" className="suggestion-card" onClick={() => usePromptSuggestion(label)}>
                        <Icon name={icon as "file" | "wand" | "search"} />
                        <span>{label}</span>
                        <Icon name="arrow" />
                      </button>
                    ))}
                  </div>
                  <div className="capability-line">
                    <span><Icon name="check" /> Document grounded</span>
                    <span><Icon name="check" /> Registered tools</span>
                    <span><Icon name="check" /> Live streaming</span>
                  </div>
                  <div className="workflow-panel" aria-label="Agent execution workflow">
                    <div className="workflow-heading">
                      <span>How AgentForge works</span>
                      <small>Outcome-oriented runtime</small>
                    </div>
                    <div className="workflow-steps">
                      <div className="workflow-step"><span>01</span><strong>Understand</strong><small>Interpret the request</small></div>
                      <i>→</i>
                      <div className="workflow-step"><span>02</span><strong>Ground</strong><small>Use owned evidence</small></div>
                      <i>→</i>
                      <div className="workflow-step"><span>03</span><strong>Act</strong><small>Run allowed tools</small></div>
                      <i>→</i>
                      <div className="workflow-step"><span>04</span><strong>Verify</strong><small>Return evidence</small></div>
                    </div>
                  </div>
                </section>
              ) : (
                <div className="thread">
                  {activeThread?.messages.map((message) => {
                    const isUser = message.role.toLowerCase() === "user";
                    return (
                      <article className={"message " + (isUser ? "message-user" : "message-assistant")} key={message.id}>
                        <div className="message-avatar">{isUser ? <Icon name="user" /> : <Icon name="spark" />}</div>
                        <div className="message-body">
                          <div className="message-meta">
                            <strong>{isUser ? "You" : "AgentForge"}</strong>
                            <span>{formatTime(message.created_at)}</span>
                          </div>
                          <div className="message-text">{message.content}</div>
                        </div>
                      </article>
                    );
                  })}

                  {pendingQuestion && (
                    <article className="message message-user pending-message">
                      <div className="message-avatar"><Icon name="user" /></div>
                      <div className="message-body">
                        <div className="message-meta"><strong>You</strong><span>now</span></div>
                        <div className="message-text">{pendingQuestion}</div>
                      </div>
                    </article>
                  )}

                  {answer && (
                    <article className="message message-assistant live-answer">
                      <div className="message-avatar"><Icon name="spark" /></div>
                      <div className="message-body">
                        <div className="message-meta">
                          <strong>AgentForge</strong>
                          <span>{busy ? "streaming" : answerLabel(answer.answer_kind)}</span>
                        </div>
                        <div className="answer-shell">
                          {busy && !answer.answer ? (
                            <div className="thinking-line" aria-live="polite"><span /><span /><span /><em>AgentForge is working…</em></div>
                          ) : (
                            <div className="message-text" aria-live="polite">
                              {answer.answer}
                              {busy && <span className="cursor" aria-hidden="true" />}
                            </div>
                          )}

                          {activeTool && (
                            <div className="working-pill" role="status">
                              <span className="working-spinner" />
                              <span>Running <strong>{activeTool}</strong></span>
                            </div>
                          )}

                          <div className={"run-status " + (busy ? "is-live" : "is-complete")} aria-live="polite">
                            <div className="run-status-main">
                              <span className="run-status-indicator" />
                              <div>
                                <strong>{runtimeStage(busy, activeTool, answer.events).label}</strong>
                                <small>{runtimeStage(busy, activeTool, answer.events).detail}</small>
                              </div>
                            </div>
                            <div className="run-status-metrics">
                              <span><b>{answer.sources.length}</b> evidence</span>
                              <span><b>{answer.tools_used.length}</b> tools</span>
                              <span><b>{answer.events.length}</b> events</span>
                            </div>
                          </div>

                          {!busy && answer.sources.length > 0 && (
                            <div className="source-section">
                              <div className="source-heading">
                                <div>
                                  <span>Evidence</span>
                                  <em>owner-scoped · retrieved</em>
                                </div>
                                <small>{answer.sources.length} source{answer.sources.length === 1 ? "" : "s"}</small>
                              </div>
                              <div className="source-grid">
                                {answer.sources.map((source) => <SourceCard key={source.chunk_id} source={source} />)}
                              </div>
                            </div>
                          )}

                          {!busy && (answer.tools_used.length > 0 || answer.events.length > 0) && (
                            <div className="activity-panel">
                              <button type="button" className="activity-trigger" onClick={() => setActivityOpen((value) => !value)}>
                                <span><Icon name="wand" /> Activity</span>
                                <span>{answer.tools_used.length ? String(answer.tools_used.length) + " tool" + (answer.tools_used.length === 1 ? "" : "s") : "trace"}</span>
                                <Icon name="chevron" />
                              </button>
                              {activityOpen && (
                                <ol className="activity-list">
                                  {answer.events.map((item, index) => (
                                    <li key={item.event + "-" + index}>
                                      <span className="activity-dot"><Icon name="check" /></span>
                                      <span>
                                        {item.event.split("_").join(" ")}
                                        {item.tool ? " · " + item.tool : ""}
                                        {item.detail ? " · " + item.detail : ""}
                                      </span>
                                    </li>
                                  ))}
                                </ol>
                              )}
                            </div>
                          )}

                          {!busy && answer.sources.length === 0 && answer.answer_kind === "INSUFFICIENT_EVIDENCE" && (
                            <div className="insufficient-note"><Icon name="search" /> No included evidence matched this request.</div>
                          )}
                        </div>
                      </div>
                    </article>
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>

            {error && (
              <div className="error-banner" role="alert">
                <div><Icon name="close" /><span>{error}</span></div>
                <button type="button" onClick={() => setError(null)} aria-label="Dismiss error"><Icon name="close" /></button>
              </div>
            )}

            <div className="composer-wrap">
              <div className="composer-hint">
                <span><Icon name="spark" /> Agent mode</span>
                <span>{documents.length} {documentCountLabel} · {conversations.length} {conversationCountLabel}</span>
                <span className="desktop-only">Secure session</span>
              </div>
              <form className="composer" onSubmit={sendMessage}>
                <textarea
                  rows={1}
                  maxLength={5000}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder="Ask AgentForge anything…"
                  aria-label="Message AgentForge"
                  disabled={busy}
                />
                <div className="composer-bottom">
                  <span>{question.length}/5000</span>
                  <div className="composer-actions">
                    {busy && (
                      <button type="button" className="secondary-action" onClick={cancelStream}>
                        <Icon name="close" /> Stop
                      </button>
                    )}
                    <button className="primary-action send-action" disabled={busy || !question.trim()} aria-label="Send message">
                      <span>{busy ? "Working" : "Send"}</span>
                      <Icon name="send" />
                    </button>
                  </div>
                </div>
              </form>
              <p className="composer-disclaimer">AgentForge can make mistakes. Verify important information against your source documents.</p>
            </div>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}

function SourceCard({ source }: { source: SourceReference }) {
  return (
    <div className="source-card">
      <div className="source-icon"><Icon name="file" /></div>
      <div className="source-copy">
        <strong title={source.filename}>{source.filename}</strong>
        <span>Chunk {source.chunk_index} · similarity {source.similarity.toFixed(3)}</span>
      </div>
      <span className="source-id">#{shortId(source.chunk_id)}</span>
    </div>
  );
}

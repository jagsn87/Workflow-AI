import React from 'react';
import {
  Calendar,
  FolderKanban,
  Inbox,
  Layers,
  Moon,
  Shield,
  Sun,
  Users,
} from 'lucide-react';
import { GoogleSignInButton } from './ui/GoogleSignInButton';

interface LoginScreenProps {
  onSignIn: () => void;
  loading: boolean;
  errorMessage: string | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onSignIn,
  loading,
  errorMessage,
  darkMode,
  onToggleDarkMode,
}) => {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#08101D] dark:text-slate-100">
      {/* Clean 3-zone top bar */}
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-8 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
        <span className="font-display text-lg font-bold tracking-tight text-[#0B192C] whitespace-nowrap shrink-0 dark:text-white">
          WorkFlow AI
        </span>
        <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex dark:text-slate-300">
          <a href="#capabilities" className="whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-white">
            Unified Inbox
          </a>
          <a href="#capabilities" className="whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-white">
            Client 360
          </a>
          <a href="#capabilities" className="whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-white">
            Meetings & Drive
          </a>
          <a href="#portal-access" className="whitespace-nowrap transition-colors hover:text-slate-900 dark:hover:text-white">
            Client Portal
          </a>
        </nav>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-[#0F1D32] dark:text-slate-300 dark:hover:bg-slate-800"
            aria-label="Toggle light and dark theme"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 items-stretch gap-10 px-6 py-14 lg:grid-cols-12 lg:py-20">
        {/* Left Editorial Column */}
        <section className="flex flex-col justify-between lg:col-span-7">
          <div>
            <p className="text-sm font-medium text-cyan-700 dark:text-cyan-400">
              Enterprise Client Operations Platform
            </p>
            <h1 className="mt-3 max-w-2xl font-display text-4xl font-bold tracking-tight text-[#0B192C] [text-wrap:balance] sm:text-5xl dark:text-white">
              One Workspace. Every Conversation. Every Action.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
              Unify Gmail, WhatsApp Business, Google Calendar, Google Drive, Client 360 records,
              approvals, and AI workflow automation inside a single role-governed operating system
              built for internal teams and external clients.
            </p>
          </div>

          <div
            id="capabilities"
            className="mt-12 grid grid-cols-1 gap-6 border-t border-slate-200 pt-8 sm:grid-cols-2 dark:border-slate-800"
          >
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0B192C] dark:text-white">
                <Inbox className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                Smart Unified Inbox
              </div>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Gmail and WhatsApp Business threads triaged across 12 AI categories with human-approved drafts.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0B192C] dark:text-white">
                <Users className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                Client 360 Timeline
              </div>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Every email, WhatsApp thread, meeting, deliverable, note, and Drive file tied to one profile.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0B192C] dark:text-white">
                <Calendar className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                Meetings & AI Summaries
              </div>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Google Calendar sync with client-safe summary approvals and one-click action item tasks.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0B192C] dark:text-white">
                <FolderKanban className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                Drive Hub & Client Portal
              </div>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Strict database-enforced separation between internal team workspace and external client views.
              </p>
            </div>
          </div>
        </section>

        {/* Right Sign-In Panel */}
        <section
          id="portal-access"
          className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-8 lg:col-span-5 dark:border-slate-800 dark:bg-[#0F1D32]"
        >
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0B192C] text-cyan-400 dark:bg-blue-600 dark:text-white">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-semibold text-[#0B192C] dark:text-white">
                  Sign in to WorkFlow AI
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Internal Team Workspace & External Client Portal
                </p>
              </div>
            </div>

            <p className="mt-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Sign in with your Google account. Internal team members are routed directly to their
              role-scoped workspace with live Gmail, Calendar, and Drive sync; invited clients
              enter their isolated Client Portal automatically.
            </p>

            <div className="mt-6">
              <GoogleSignInButton
                onClick={onSignIn}
                disabled={loading}
                label={loading ? 'Signing in...' : 'Sign in with Google'}
              />
            </div>

            {errorMessage && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {errorMessage}
              </div>
            )}
          </div>

          <div className="mt-8 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
              <span>
                Role-based access control (Super Admin, Admin, Manager, Team Member) and external
                client record isolation are enforced directly at the database rule layer.
              </span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};

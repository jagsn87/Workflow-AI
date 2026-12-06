import React, { useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  FilePlus2,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import { createDocumentRecord, createNotification } from '../lib/firestoreService';
import { createDriveFolder, uploadDriveFile } from '../lib/workspaceApi';
import type {
  Client,
  ConfirmDialogOptions,
  DocumentRecord,
  DocumentStatus,
  DriveFileItem,
} from '../types/workflow';

interface DocumentsViewProps {
  orgId: string;
  user: User;
  clients: Client[];
  documents: DocumentRecord[];
  driveFiles: DriveFileItem[];
  workspaceAccessToken: string | null;
  onSyncDrive: (query?: string) => Promise<void>;
  onReconnectWorkspace: () => void;
  onConfirm: (opts: ConfirmDialogOptions, action: () => Promise<void>) => void;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onAudit: (action: string, resourceType: string, resourceId: string, details: string) => void;
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  orgId,
  user,
  clients,
  documents,
  driveFiles,
  workspaceAccessToken,
  onSyncDrive,
  onReconnectWorkspace,
  onConfirm,
  onToast,
  onAudit,
}) => {
  const [search, setSearch] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [syncing, setSyncing] = useState(false);

  // Request Missing Document / Track Document Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [docName, setDocName] = useState('');
  const [campaignFolder, setCampaignFolder] = useState('Q1 Campaign Assets');
  const [clientId, setClientId] = useState('');
  const [docStatus, setDocStatus] = useState<DocumentStatus>('awaiting_client_approval');
  const [sharedWithClient, setSharedWithClient] = useState(true);
  const [driveLink, setDriveLink] = useState('');

  // New Drive Folder Modal
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const folders = useMemo(
    () => Array.from(new Set(documents.map((d) => d.campaignFolder).filter(Boolean))),
    [documents]
  );

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (selectedFolder !== 'all' && d.campaignFolder !== selectedFolder) return false;
      if (q) {
        const hay = `${d.name} ${d.campaignFolder} ${d.clientName || ''} ${d.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [documents, search, selectedFolder]);

  const handleSyncClick = async () => {
    setSyncing(true);
    try {
      await onSyncDrive(search);
    } finally {
      setSyncing(false);
    }
  };

  const handleUploadToDrive = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!workspaceAccessToken) {
      onToast('error', 'Connect Google Drive', 'Reconnect Google Workspace to upload files directly to Google Drive.');
      return;
    }

    const firstClient = clients[0];
    onConfirm(
      {
        title: 'Upload File to Google Drive?',
        description: `Upload "${file.name}" (${Math.max(1, Math.round(file.size / 1024))} KB) to your connected Google Drive and track it in WorkFlow AI?`,
        confirmLabel: 'Upload to Drive',
        details: [`File: ${file.name}`, `Folder Tag: ${selectedFolder === 'all' ? 'General Campaign' : selectedFolder}`],
      },
      async () => {
        const uploaded = await uploadDriveFile(workspaceAccessToken, file);
        const docId = await createDocumentRecord(
          orgId,
          user.uid,
          user.displayName || user.email || 'Team',
          {
            name: uploaded.name,
            campaignFolder: selectedFolder === 'all' ? 'General Campaign' : selectedFolder,
            driveFileId: uploaded.id,
            driveWebViewLink: uploaded.webViewLink || '',
            mimeType: uploaded.mimeType,
            clientId: firstClient?.id || '',
            clientName: firstClient?.fullName || '',
            clientEmail: firstClient?.email || '',
            status: 'uploaded',
            sharedWithClient: false,
          }
        );
        onAudit('upload_drive_file', 'document', docId, `Uploaded "${uploaded.name}" to Google Drive`);
        onToast('success', 'Uploaded to Google Drive', uploaded.name);
        await onSyncDrive();
      }
    );
    e.target.value = '';
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceAccessToken || !newFolderName.trim()) return;
    onConfirm(
      {
        title: 'Create Google Drive Campaign Folder?',
        description: `Create folder "${newFolderName.trim()}" inside your connected Google Drive?`,
        confirmLabel: 'Create Folder',
      },
      async () => {
        const folder = await createDriveFolder(workspaceAccessToken, newFolderName.trim());
        setShowFolderModal(false);
        setNewFolderName('');
        onAudit('create_drive_folder', 'document', folder.id, `Created Drive folder "${folder.name}"`);
        onToast('success', 'Campaign Folder Created', folder.name);
        await onSyncDrive();
      }
    );
  };

  const handleTrackDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = clients.find((c) => c.id === clientId);
    const id = await createDocumentRecord(
      orgId,
      user.uid,
      user.displayName || user.email || 'Team',
      {
        name: docName.trim(),
        campaignFolder: campaignFolder.trim() || 'General Campaign',
        driveFileId: '',
        driveWebViewLink: driveLink.trim(),
        mimeType: 'application/octet-stream',
        clientId: client?.id || '',
        clientName: client?.fullName || '',
        clientEmail: client?.email || '',
        status: docStatus,
        sharedWithClient,
      }
    );
    if (client && sharedWithClient && client.portalEnabled) {
      await createNotification(
        orgId,
        user.uid,
        client.portalEmail || client.email,
        docStatus === 'missing_requested'
          ? 'Document Requested'
          : 'Document Shared for Review',
        `${docName.trim()} (${campaignFolder.trim()})`,
        'documents'
      );
    }
    onAudit('track_document', 'document', id, `Tracked document "${docName.trim()}" (${docStatus})`);
    setShowAddModal(false);
    setDocName('');
    setDriveLink('');
    onToast('success', 'Document Record Saved');
  };

  const handleImportDriveFile = async (file: DriveFileItem) => {
    const id = await createDocumentRecord(
      orgId,
      user.uid,
      user.displayName || user.email || 'Team',
      {
        name: file.name,
        campaignFolder: selectedFolder === 'all' ? 'Google Drive Synced' : selectedFolder,
        driveFileId: file.id,
        driveWebViewLink: file.webViewLink || '',
        mimeType: file.mimeType,
        clientId: '',
        clientName: '',
        clientEmail: '',
        status: 'uploaded',
        sharedWithClient: false,
      }
    );
    onAudit('link_drive_file', 'document', id, `Linked Drive file "${file.name}"`);
    onToast('success', 'Drive File Linked to Campaign Hub');
  };

  const handleUpdateDoc = async (docItem: DocumentRecord, updates: Partial<DocumentRecord>) => {
    await updateDoc(doc(db, `organizations/${orgId}/documents/${docItem.id}`), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
    onToast('success', 'Document Updated');
  };

  const trackedDriveIds = useMemo(
    () => new Set(documents.map((d) => d.driveFileId).filter(Boolean)),
    [documents]
  );
  const unlinkedDriveFiles = useMemo(
    () => driveFiles.filter((f) => !trackedDriveIds.has(f.id)),
    [driveFiles, trackedDriveIds]
  );

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="relative min-w-[240px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaign documents, folders, or Drive files..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm dark:border-slate-700 dark:bg-[#08101D]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={handleUploadToDrive}
          />
          {workspaceAccessToken ? (
            <>
              <button
                type="button"
                onClick={handleSyncClick}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                Sync Drive
              </button>
              <button
                type="button"
                onClick={() => setShowFolderModal(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                New Drive Folder
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload to Drive
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onReconnectWorkspace}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
            >
              <HardDrive className="h-3.5 w-3.5" />
              Connect Google Drive
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Request / Track Document
          </button>
        </div>
      </div>

      {/* Campaign Folder Segmented Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto">
        <button
          type="button"
          onClick={() => setSelectedFolder('all')}
          className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
            selectedFolder === 'all'
              ? 'bg-[#0B192C] text-white dark:bg-blue-600'
              : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          All Campaign Folders ({documents.length})
        </button>
        {folders.map((folder) => (
          <button
            key={folder}
            type="button"
            onClick={() => setSelectedFolder(folder)}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
              selectedFolder === folder
                ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {folder}
          </button>
        ))}
      </div>

      {/* Tracked Campaign Documents Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="px-4 py-3">Document Name</th>
              <th className="px-4 py-3">Campaign Folder</th>
              <th className="px-4 py-3">Client</th>
              <th className="px-4 py-3">Approval State</th>
              <th className="px-4 py-3">Client Portal</th>
              <th className="px-4 py-3 text-right">Drive Link</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredDocs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                  No tracked campaign documents yet. Upload to Google Drive or request a client document.
                </td>
              </tr>
            ) : (
              filteredDocs.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#0B192C] dark:text-white">{d.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Added by {d.uploadedByName}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                    {d.campaignFolder}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <select
                      value={d.clientId || ''}
                      onChange={(e) => {
                        const c = clients.find((x) => x.id === e.target.value);
                        handleUpdateDoc(d, {
                          clientId: c?.id || '',
                          clientName: c?.fullName || '',
                          clientEmail: c?.email || '',
                        });
                      }}
                      className="max-w-[160px] rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-[#08101D]"
                    >
                      <option value="">Unlinked</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={d.status}
                      onChange={(e) =>
                        handleUpdateDoc(d, { status: e.target.value as DocumentStatus })
                      }
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-[#08101D]"
                    >
                      <option value="uploaded">Uploaded</option>
                      <option value="awaiting_client_approval">Awaiting Client Approval</option>
                      <option value="approved">Approved</option>
                      <option value="missing_requested">Missing / Requested</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <button
                      type="button"
                      onClick={() => handleUpdateDoc(d, { sharedWithClient: !d.sharedWithClient })}
                      className={`font-medium ${
                        d.sharedWithClient
                          ? 'text-cyan-700 dark:text-cyan-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {d.sharedWithClient ? 'Shared with Client' : 'Internal Only'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right text-xs">
                    {d.driveWebViewLink ? (
                      <a
                        href={d.driveWebViewLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
                      >
                        Open <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Live Google Drive Explorer */}
      {unlinkedDriveFiles.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0F1D32]">
          <h3 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
            Recent Google Drive Files ({unlinkedDriveFiles.length})
          </h3>
          <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {unlinkedDriveFiles.slice(0, 10).map((file) => (
              <div key={file.id} className="flex items-center justify-between gap-4 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                    {file.name}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {file.mimeType}
                    {file.modifiedTime
                      ? ` · Modified ${new Date(file.modifiedTime).toLocaleDateString()}`
                      : ''}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {file.webViewLink && (
                    <a
                      href={file.webViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    >
                      View
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => handleImportDriveFile(file)}
                    className="font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
                  >
                    Link to Campaign Hub
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Track / Request Document Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleTrackDocument}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Track or Request Client Document
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="Document name (e.g. Brand_Guidelines_2026.pdf)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <input
                type="text"
                required
                value={campaignFolder}
                onChange={(e) => setCampaignFolder(e.target.value)}
                placeholder="Campaign folder name"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  <option value="">Select Client...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} — {c.companyName}
                    </option>
                  ))}
                </select>
                <select
                  value={docStatus}
                  onChange={(e) => setDocStatus(e.target.value as DocumentStatus)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  <option value="awaiting_client_approval">Awaiting Client Approval</option>
                  <option value="missing_requested">Request Missing from Client</option>
                  <option value="uploaded">Uploaded</option>
                  <option value="approved">Approved</option>
                </select>
              </div>
              <input
                type="url"
                value={driveLink}
                onChange={(e) => setDriveLink(e.target.value)}
                placeholder="Google Drive link (optional)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={sharedWithClient}
                  onChange={(e) => setSharedWithClient(e.target.checked)}
                />
                Visible in External Client Portal
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
              >
                Save Document
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Drive Folder Modal */}
      {showFolderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreateFolder}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
              Create Google Drive Folder
            </h3>
            <input
              type="text"
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g. Meridian — Q1 Launch Campaign"
              className="mt-4 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
            />
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowFolderModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                Create Folder
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

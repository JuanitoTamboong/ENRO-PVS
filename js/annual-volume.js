// ============================================================
// ANNUAL VOLUME PAGE — DB-backed ledger with pagination
// ============================================================
let selectedPermitteeId = null;

let annualAllPermittees = [];
let annualCurrentPage = 1;
const ANNUAL_PAGE_SIZE = 25;
let annualTransactions = [];
let editingTransactionId = null;
let pendingDeleteTransactionId = null;

const LOW_VOLUME_THRESHOLD = 100;

// ------------------------------------------------------------
// PRICING
// ------------------------------------------------------------
const MATERIAL_RATES = {
    'gravel': 75.00,
    'sand': 50.00,
    'rubbles': 90.00,
    'mixed sand': 50.00,
    'earthsoil': 50.00
};

function computeAmount(volume, materialType) {
    const v = parseFloat(volume) || 0;
    const type = (materialType || '').toLowerCase().trim();
    const rate = MATERIAL_RATES[type] || 0;
    return Math.round(v * rate * 100) / 100;
}

function getClient() {
    return window.supabaseClient ||
           (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
}

// ------------------------------------------------------------
// Map DB row to internal shape
// ------------------------------------------------------------
function mapTxRow(t) {
    return {
        id:         t.id,
        date:       t.date,
        drNo:       t.dr_no,
        drPieces:   Number(t.dr_pieces) || 1,
        volume:     Number(t.volume),
        amount:     Number(t.amount),
        orNo:       t.op_no,
        truckLoad:  t.truck_load,
        material:   t.material || '—',
        prevBal:    Number(t.prev_balance),
        newBal:     Number(t.new_balance),
        recordedBy: t.recorded_by,
        recordedAt: t.recorded_at
    };
}

// ------------------------------------------------------------
// AUTO-COMPUTE STATUS — delegates safely to utils.js
// ------------------------------------------------------------
function getAnnualStatus(p) {
    const remaining = Number(p.remainingVol) || 0;
    const allowed   = Number(p.allowedVol)   || 0;

    if (typeof window.computeStatus === 'function') {
        return window.computeStatus(remaining, allowed, p.endDate, p.status);
    }

    const endDateText = String(p.endDate || '').slice(0, 10);
    const end = endDateText ? new Date(`${endDateText}T00:00:00`) : null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (p.status === 'Expired' || (end && !isNaN(end.getTime()) && end < today)) {
        return { label: 'Expired', css: 'bg-ink-100 text-ink-600 border-ink-200' };
    }
    if (remaining <= 0) {
        return { label: 'Fully Consumed', css: 'bg-rose-50 text-rose-700 border-rose-200' };
    }
    if (remaining <= LOW_VOLUME_THRESHOLD) {
        return { label: 'Nearly Exhausted', css: 'bg-rose-50 text-rose-700 border-rose-200' };
    }
    const pct = allowed > 0 ? (remaining / allowed) * 100 : 0;
    if (pct <= 25) {
        return { label: 'Low Production', css: 'bg-amber-50 text-amber-700 border-amber-200' };
    }
    return { label: 'Active', css: 'bg-enro-50 text-enro-700 border-enro-200' };
}

// ------------------------------------------------------------
// INJECT ANNUAL VOLUME MODAL ANIMATION CSS (once)
// ------------------------------------------------------------
function ensureAnnualModalStyles() {
    if (document.getElementById('annual-modal-animations')) return;

    const style = document.createElement('style');
    style.id = 'annual-modal-animations';
    style.innerHTML = `
        @keyframes annualOverlayIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes annualOverlayOut { from { opacity: 1; } to { opacity: 0; } }
        @keyframes annualCardIn {
            0%   { opacity: 0; transform: translateY(24px) scale(0.92); }
            60%  { opacity: 1; transform: translateY(-4px) scale(1.02); }
            100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes annualCardOut {
            0%   { opacity: 1; transform: translateY(0) scale(1); }
            100% { opacity: 0; transform: translateY(16px) scale(0.94); }
        }
        @keyframes annualIconPop {
            0%   { opacity: 0; transform: scale(0.5) rotate(-90deg); }
            60%  { opacity: 1; transform: scale(1.15) rotate(8deg); }
            100% { opacity: 1; transform: scale(1) rotate(0deg); }
        }
        @keyframes annualTextIn {
            from { opacity: 0; transform: translateY(6px); }
            to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes annualSectionUnderline {
            from { width: 0; }
            to   { width: 100%; }
        }
        #modal-add-tx.active,
        #modal-delete-tx.active { animation: annualOverlayIn 0.26s ease-out both; }
        #modal-add-tx.closing,
        #modal-delete-tx.closing { animation: annualOverlayOut 0.22s ease-in both; }
        #modal-add-tx.active .modal-card,
        #modal-delete-tx.active .modal-card {
            animation: annualCardIn 0.42s cubic-bezier(0.34, 1.56, 0.64, 1) both;
            transform-origin: center center;
        }
        #modal-add-tx.closing .modal-card,
        #modal-delete-tx.closing .modal-card { animation: annualCardOut 0.24s ease-in both; }
        #modal-add-tx.active [style*="border-radius:9999px"],
        #modal-delete-tx.active [style*="border-radius:9999px"] {
            animation: annualIconPop 0.55s cubic-bezier(0.34, 1.56, 0.64, 1) 0.08s both;
        }
        #modal-add-tx.active .form-stagger > * { animation: annualTextIn 0.34s ease-out both; }
        #modal-add-tx.active .form-stagger > *:nth-child(1) { animation-delay: 0.10s; }
        #modal-add-tx.active .form-stagger > *:nth-child(2) { animation-delay: 0.14s; }
        #modal-add-tx.active .form-stagger > *:nth-child(3) { animation-delay: 0.18s; }
        #modal-add-tx.active .form-stagger > *:nth-child(4) { animation-delay: 0.22s; }
        #modal-add-tx.active .form-stagger > *:nth-child(5) { animation-delay: 0.26s; }
        #modal-add-tx.active .form-stagger > *:nth-child(6) { animation-delay: 0.30s; }
        #modal-add-tx .modal-close-icon,
        #modal-delete-tx .modal-close-icon {
            transition: transform 0.2s ease, background 0.2s ease, color 0.2s ease;
        }
        #modal-add-tx .modal-close-icon:hover,
        #modal-delete-tx .modal-close-icon:hover { transform: rotate(90deg) scale(1.05); }
        #modal-add-tx .btn-secondary, #modal-add-tx .btn-primary, #modal-add-tx .modal-btn,
        #modal-delete-tx .btn-secondary, #modal-delete-tx .btn-primary, #modal-delete-tx .modal-btn {
            flex-shrink: 0;
            white-space: nowrap;
        }
        #modal-add-tx .input-field { transition: border-color 0.2s ease, box-shadow 0.25s ease, background 0.2s ease; }
        #modal-add-tx .input-field:focus { border-color: #16a34a; box-shadow: 0 0 0 4px rgba(22, 163, 74, 0.08); background: #fafffb; }
        #modal-add-tx.active .form-section-title { position: relative; display: inline-block; }
        #modal-add-tx.active .form-section-title::after {
            content: ''; position: absolute; bottom: -3px; left: 0; height: 2px;
            background: #16a34a; border-radius: 1px;
            animation: annualSectionUnderline 0.5s cubic-bezier(0.22, 1, 0.36, 1) 0.2s both;
        }
        #modal-add-tx .btn-primary, #modal-add-tx .btn-secondary, #modal-add-tx .modal-btn,
        #modal-delete-tx .btn-primary, #modal-delete-tx .btn-secondary, #modal-delete-tx .modal-btn {
            transition: background-color 0.2s ease, transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.22s ease, color 0.18s ease;
        }
        #modal-add-tx .btn-primary:hover, #modal-add-tx .btn-secondary:hover,
        #modal-delete-tx .btn-primary:hover, #modal-delete-tx .btn-secondary:hover { transform: translateY(-1px); }
        #modal-add-tx .btn-primary:active, #modal-add-tx .btn-secondary:active,
        #modal-delete-tx .btn-primary:active, #modal-delete-tx .btn-secondary:active { transform: scale(0.97); }
        #modal-delete-tx .modal-btn--danger:hover:not(:disabled) {
            transform: translateY(-1px) scale(1.02);
            background-color: #be123c;
            animation: dangerPulse 1.4s ease-out infinite;
        }
        @keyframes dangerPulse {
            0%   { box-shadow: 0 0 0 0 rgba(225, 29, 72, 0.55); }
            70%  { box-shadow: 0 0 0 10px rgba(225, 29, 72, 0); }
            100% { box-shadow: 0 0 0 0 rgba(225, 29, 72, 0); }
        }
    `;
    document.head.appendChild(style);
}

function smoothOpenModal(modalId) {
    ensureAnnualModalStyles();
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.remove('closing');
    modal.style.display = 'flex';
    void modal.offsetWidth;
    modal.classList.add('active');
}

function smoothCloseModal(modalId, onClosed) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.remove('active');
    modal.classList.add('closing');
    setTimeout(() => {
        modal.classList.remove('closing');
        modal.style.display = '';
        if (typeof onClosed === 'function') onClosed();
    }, 250);
}

async function reloadPermitteesFromDb() {
    const client = getClient();
    if (!client) return;

    const { data, error } = await client
        .from('permittees')
        .select('*')
        .order('created_at', { ascending: true });

    if (error) {
        if (typeof window.showToast === 'function') {
            window.showToast('Failed to load permittees: ' + error.message, 'error');
        }
        return;
    }

    window.permitteesData = (data || []).map(row =>
        typeof window.mapDbRowToPermittee === 'function'
            ? window.mapDbRowToPermittee(row)
            : row
    );
    if (typeof savePermittees === 'function') savePermittees(window.permitteesData);
}

// ------------------------------------------------------------
// Bootstrap
// ------------------------------------------------------------
async function bootAnnualPage() {
    const client = getClient();
    if (!client) return;

    const { data: { session } } = await client.auth.getSession();
    if (!session) {
        window.location.href = '../index.html';
        return;
    }

    await reloadPermitteesFromDb();

    const urlId = new URLSearchParams(window.location.search).get('id');
    if (urlId) {
        selectedPermitteeId = urlId;
        showLedgerView();
    } else {
        showListView();
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootAnnualPage);
} else {
    bootAnnualPage();
}

// ------------------------------------------------------------
// View switching
// ------------------------------------------------------------
function showListView() {
    document.getElementById('annual-level-1-list').classList.remove('hidden');
    document.getElementById('annual-level-2-ledger').classList.add('hidden');
    renderAnnualLevel1List(window.permitteesData || []);
}

function showLedgerView() {
    document.getElementById('annual-level-1-list').classList.add('hidden');
    document.getElementById('annual-level-2-ledger').classList.remove('hidden');
    populateAnnualDropdown();
    loadPermitteeLedger(selectedPermitteeId);
}

function backToAnnualList() {
    history.replaceState(null, '', './annual-volume.html');
    selectedPermitteeId = null;
    showListView();
}

// ------------------------------------------------------------
// Level 1: List
// ------------------------------------------------------------
function renderAnnualLevel1List(data) {
    annualAllPermittees = data || [];

    const badge = document.getElementById('annual-count-badge');
    if (badge) {
        badge.innerText = `${annualAllPermittees.length} ${annualAllPermittees.length === 1 ? 'entry' : 'entries'}`;
    }

    const tbody = document.getElementById('annual-list-tbody');
    if (!tbody) return;

    if (annualAllPermittees.length === 0) {
        tbody.innerHTML = `
            <tr><td colspan="7">
                <div class="empty-state">
                    <i class="fa-solid fa-inbox"></i>
                    No permittees match your search.
                </div>
            </td></tr>`;
        renderAnnualPagination(0);
        return;
    }

    const totalPages = Math.max(1, Math.ceil(annualAllPermittees.length / ANNUAL_PAGE_SIZE));
    if (annualCurrentPage > totalPages) annualCurrentPage = totalPages;
    if (annualCurrentPage < 1) annualCurrentPage = 1;

    const start = (annualCurrentPage - 1) * ANNUAL_PAGE_SIZE;
    const pageRows = annualAllPermittees.slice(start, start + ANNUAL_PAGE_SIZE);

    const esc  = window.escapeHtml    || ((s) => s);
    const fmt  = window.formatNumber  || ((n) => n);

    tbody.innerHTML = pageRows.map((p, index) => {
        const s = getAnnualStatus(p);
        return `
            <tr class="cursor-pointer" onclick="openAnnualLedgerById('${p.id}')">
                <td class="row-number text-center">${start + index + 1}</td>
                <td class="font-bold text-ink-900">${esc(p.name)}</td>
                <td><span class="font-mono text-xs font-semibold text-enro-700">${esc(p.permitNo)}</span></td>
                <td class="text-right font-bold ${p.remainingVol <= LOW_VOLUME_THRESHOLD ? 'text-rose-600' : 'text-enro-700'}">
                    ${fmt(p.remainingVol)} <span class="text-[10px] font-normal text-ink-400">cu.m</span>
                </td>
                <td class="text-right text-ink-600">
                    ${fmt(p.allowedVol)} <span class="text-[10px] text-ink-400">cu.m</span>
                </td>
                <td class="text-center"><span class="status-badge ${s.css}">${s.label}</span></td>
                <td class="text-center"><span class="text-[11px] font-bold text-enro-700">Open →</span></td>
            </tr>
        `;
    }).join('');

    renderAnnualPagination(annualAllPermittees.length);
}

function filterAnnualListTable() {
    const searchInput  = document.getElementById('annual-list-search');
    const statusFilter = document.getElementById('annual-status-filter');

    const q = searchInput ? searchInput.value.toLowerCase() : '';
    const selectedStatus = statusFilter ? statusFilter.value : '';

    annualCurrentPage = 1;

    renderAnnualLevel1List(
        (window.permitteesData || []).filter(p => {
            const matchesSearch =
                (p.name     || '').toLowerCase().includes(q) ||
                (p.permitNo || '').toLowerCase().includes(q);

            const statusInfo = getAnnualStatus(p);
            const matchesStatus = (selectedStatus === '' || statusInfo.label === selectedStatus);

            return matchesSearch && matchesStatus;
        })
    );
}

function openAnnualLedgerById(id) {
    selectedPermitteeId = String(id);
    history.replaceState(null, '', `./annual-volume.html?id=${selectedPermitteeId}`);
    showLedgerView();
}

// ------------------------------------------------------------
// Pagination
// ------------------------------------------------------------
function renderAnnualPagination(totalRows) {
    const rangeEl = document.getElementById('annual-pagination-range');
    const totalEl = document.getElementById('annual-pagination-total');
    const prevBtn = document.getElementById('annual-pagination-prev');
    const nextBtn = document.getElementById('annual-pagination-next');
    const pagesEl = document.getElementById('annual-pagination-pages');

    if (totalRows === 0) {
        if (rangeEl) rangeEl.innerText = '0–0';
        if (totalEl) totalEl.innerText = '0';
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
        if (pagesEl)  pagesEl.innerHTML = '';
        return;
    }

    const totalPages = Math.max(1, Math.ceil(totalRows / ANNUAL_PAGE_SIZE));
    const start = (annualCurrentPage - 1) * ANNUAL_PAGE_SIZE + 1;
    const end   = Math.min(annualCurrentPage * ANNUAL_PAGE_SIZE, totalRows);

    if (rangeEl) rangeEl.innerText = `${start}–${end}`;
    if (totalEl) totalEl.innerText = totalRows;
    if (prevBtn) prevBtn.disabled = (annualCurrentPage === 1);
    if (nextBtn) nextBtn.disabled = (annualCurrentPage === totalPages);

    if (pagesEl) {
        const pages = [];
        const push = (n) => pages.push(
            `<button class="pagination-page ${n === annualCurrentPage ? 'is-active' : ''}"
                     onclick="goToAnnualPage(${n})">${n}</button>`
        );
        const pushEllipsis = () => pages.push(`<span class="pagination-ellipsis">…</span>`);

        if (totalPages <= 7) {
            for (let i = 1; i <= totalPages; i++) push(i);
        } else {
            push(1);
            if (annualCurrentPage > 3) pushEllipsis();
            const from = Math.max(2, annualCurrentPage - 1);
            const to   = Math.min(totalPages - 1, annualCurrentPage + 1);
            for (let i = from; i <= to; i++) push(i);
            if (annualCurrentPage < totalPages - 2) pushEllipsis();
            push(totalPages);
        }
        pagesEl.innerHTML = pages.join('');
    }
}

function goToAnnualPage(n) {
    const totalPages = Math.max(1, Math.ceil(annualAllPermittees.length / ANNUAL_PAGE_SIZE));
    if (n < 1 || n > totalPages || n === annualCurrentPage) return;
    annualCurrentPage = n;
    renderAnnualLevel1List(annualAllPermittees);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}
function goToAnnualPrevPage() { goToAnnualPage(annualCurrentPage - 1); }
function goToAnnualNextPage() { goToAnnualPage(annualCurrentPage + 1); }

// ------------------------------------------------------------
// Level 2: Ledger
// ------------------------------------------------------------
function populateAnnualDropdown() {
    const sel = document.getElementById('annual-permittee-select');
    if (!sel) return;

    const esc = window.escapeHtml || ((s) => s);
    sel.innerHTML = (window.permitteesData || []).map(p =>
        `<option value="${p.id}">${esc(p.name)} — ${esc(p.permitNo)}</option>`
    ).join('');
    if (selectedPermitteeId) sel.value = selectedPermitteeId;
}

async function loadPermitteeLedger(id) {
    selectedPermitteeId = String(id);
    const p = (window.permitteesData || []).find(x => String(x.id) === selectedPermitteeId);
    if (!p) return;

    const esc = window.escapeHtml   || ((s) => s);
    const fmt = window.formatNumber || ((n) => n);

    document.getElementById('annual-permittee-select').value = selectedPermitteeId;
    document.getElementById('breadcrumb-name').innerText = p.name;
    document.getElementById('av-name').innerText = p.name;
    document.getElementById('av-location').innerHTML =
        `<i class="fa-solid fa-location-dot text-ink-300 text-[10px]"></i><span>${esc(p.location)}</span>`;
    document.getElementById('av-permit-no').innerText = p.permitNo;
    document.getElementById('av-dates').innerText = `${p.startDate || '—'} → ${p.endDate || '—'}`;
    document.getElementById('av-allowed').innerText = `${fmt(p.allowedVol)} cu.m`;
    document.getElementById('av-remaining').innerText = `${fmt(p.remainingVol)} cu.m`;

    const allowed = Number(p.allowedVol) || 0;
    const remaining = Number(p.remainingVol) || 0;
    const used = allowed - remaining;
    const usedPct = allowed > 0 ? ((used / allowed) * 100).toFixed(1) : 0;

    const rateEl = document.getElementById('av-rate');
    if (used > 0) {
        rateEl.innerHTML = `Used: <strong class="text-ink-700">${fmt(used)}</strong> cu.m <span class="text-ink-400">(${usedPct}%)</span>`;
    } else {
        rateEl.innerHTML = `<span class="text-ink-400">No extraction yet</span>`;
    }

    const s = getAnnualStatus(p);
    document.getElementById('av-status-tag').className = `status-badge ${s.css}`;
    document.getElementById('av-status-tag').innerText = s.label;

    document.getElementById('warning-low-volume-banner')
        .classList.toggle('hidden', remaining > LOW_VOLUME_THRESHOLD);

    const client = getClient();
    const { data: txs, error } = await client
        .from('transactions')
        .select('*')
        .eq('permittee_id', p.id)
        .order('recorded_at', { ascending: false })
        .order('id', { ascending: false });

    if (error) {
        renderLedgerTable([]);
        return;
    }

    renderLedgerTable((txs || []).map(mapTxRow));
}

function renderLedgerTable(transactions) {
    const tbody = document.getElementById('annual-transactions-tbody');
    if (!tbody) return;

    annualTransactions = transactions || [];

    const esc = window.escapeHtml   || ((s) => s);
    const fmt = window.formatNumber || ((n) => n);

    if (annualTransactions.length === 0) {
        tbody.innerHTML = `
            <tr><td colspan="11">
                <div class="empty-state">
                    <i class="fa-solid fa-receipt"></i>
                    No delivery receipt transactions recorded yet.
                </div>
            </td></tr>`;
        return;
    }

    if (!tbody.__transactionActionsWired) {
        tbody.__transactionActionsWired = true;
        tbody.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-transaction-action]');
            if (!button) return;
            if (button.dataset.transactionAction === 'edit') {
                openEditTransactionModal(button.dataset.transactionId);
            } else if (button.dataset.transactionAction === 'delete') {
                openDeleteTransactionModal(button.dataset.transactionId);
            }
        });
    }

    tbody.innerHTML = annualTransactions.map((tx, index) => `
        <tr>
            <td class="row-number text-center">${index + 1}</td>
            <td class="text-ink-600 whitespace-nowrap">${esc(tx.date)}</td>
            <td class="text-right ledger-row-negative whitespace-nowrap">
                -${fmt(tx.volume)}
                <div class="text-[9px] text-ink-400 font-normal normal-case leading-tight">${esc(tx.material)}</div>
            </td>
            <td>
                <span class="font-mono text-[11px] font-semibold text-enro-700 bg-enro-50 px-1.5 py-0.5 rounded border border-enro-100">
                    ${esc(tx.drNo)}
                </span>
            </td>
            <td class="text-center">${fmt(tx.drPieces)}</td>
            <td class="text-right text-ink-700 whitespace-nowrap">₱${fmt(tx.amount)}</td>
            <td><span class="font-mono text-[11px] text-ink-500">${esc(tx.orNo || '—')}</span></td>
            <td class="text-ink-600 text-xs">${esc(tx.truckLoad || '—')}</td>
            <td class="text-right text-ink-500 whitespace-nowrap">${fmt(tx.prevBal)}</td>
            <td class="text-right ledger-row-balance whitespace-nowrap">${fmt(tx.newBal)}</td>
            <td class="text-center">
                <div class="flex items-center justify-center gap-1">
                    <button type="button" class="edit-btn" data-transaction-action="edit"
                            data-transaction-id="${esc(tx.id)}" aria-label="Edit DR entry" title="Edit">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    <button type="button" class="delete-btn" data-transaction-action="delete"
                            data-transaction-id="${esc(tx.id)}" aria-label="Delete DR entry" title="Delete">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            </td>
        </tr>
    `).join('');
}

// ------------------------------------------------------------
// Auto-fill remaining volume
// ------------------------------------------------------------
function fillRemainingVolume() {
    const p = (window.permitteesData || []).find(x => String(x.id) === selectedPermitteeId);
    if (!p) return;

    const volInput      = document.getElementById('tx-volume');
    const amountInput   = document.getElementById('tx-amount');
    const materialInput = document.getElementById('tx-material');
    const remaining     = Number(p.remainingVol) || 0;

    volInput.value = remaining.toFixed(2);

    if (amountInput && materialInput) {
        amountInput.value = computeAmount(remaining, materialInput.value).toFixed(2);
    }

    volInput.dispatchEvent(new Event('input'));

    const drInput = document.getElementById('tx-dr-no');
    if (drInput && !drInput.value) {
        const d = new Date();
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        drInput.value = `DR-${yyyy}-${mm}${dd}`;
    }
}

// ------------------------------------------------------------
// Add Transaction Modal
// ------------------------------------------------------------
function openAddTransactionModal() {
    const p = (window.permitteesData || []).find(x => String(x.id) === selectedPermitteeId);
    if (!p) return;

    editingTransactionId = null;
    const form = document.getElementById('form-add-tx');
    if (form) form.reset();
    document.getElementById('tx-modal-title').innerText = 'Record DR Entry';
    document.getElementById('tx-modal-description').innerText = 'Add delivery receipt and deduct volume';
    document.getElementById('tx-submit-label').innerText = 'Process Deduction';

    const fmt = window.formatNumber || ((n) => n);
    document.getElementById('tx-modal-permittee-name').innerText = p.name;
    document.getElementById('tx-modal-current-balance').innerText = `${fmt(p.remainingVol)} cu.m`;
    document.getElementById('tx-modal-error').classList.add('hidden');

    smoothOpenModal('modal-add-tx');

    const volInput      = document.getElementById('tx-volume');
    const amountInput   = document.getElementById('tx-amount');
    const materialInput = document.getElementById('tx-material');

    if (volInput && amountInput && materialInput && !volInput.__wiredAuto) {
        volInput.__wiredAuto = true;

        const updateAmount = () => {
            const vol = parseFloat(volInput.value) || 0;
            const material = materialInput.value;
            amountInput.value = computeAmount(vol, material).toFixed(2);
        };

        volInput.addEventListener('input',  updateAmount);
        volInput.addEventListener('change', updateAmount);
        materialInput.addEventListener('change', updateAmount);
    }

    if (form) form.scrollTop = 0;

    const dateInput = document.getElementById('tx-date');
    if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().slice(0, 10);
    }

    setTimeout(() => {
        const first = document.getElementById('tx-date');
        if (first) first.focus();
    }, 350);
}

function openEditTransactionModal(id) {
    const tx = annualTransactions.find(item => String(item.id) === String(id));
    const p = (window.permitteesData || []).find(x => String(x.id) === selectedPermitteeId);
    if (!tx || !p) {
        window.showToast && window.showToast('Transaction entry could not be found.', 'error');
        return;
    }

    openAddTransactionModal();
    editingTransactionId = String(tx.id);
    document.getElementById('tx-modal-title').innerText = 'Edit DR Entry';
    document.getElementById('tx-modal-description').innerText = 'Correct this delivery receipt entry';
    document.getElementById('tx-submit-label').innerText = 'Save Changes';
    document.getElementById('tx-date').value = tx.date || '';
    document.getElementById('tx-dr-no').value = tx.drNo || '';
    document.getElementById('tx-dr-pieces').value = tx.drPieces;
    document.getElementById('tx-volume').value = tx.volume;
    document.getElementById('tx-amount').value = tx.amount.toFixed(2);
    document.getElementById('tx-or-no').value = tx.orNo || '';
    document.getElementById('tx-truck-load').value = tx.truckLoad || '';
    const material = String(tx.material || '').toLowerCase();
    document.getElementById('tx-material').value =
        Object.prototype.hasOwnProperty.call(MATERIAL_RATES, material) ? tx.material : '';
}

function closeAddTransactionModal() {
    smoothCloseModal('modal-add-tx', () => {
        const form = document.getElementById('form-add-tx');
        if (form) form.reset();
        editingTransactionId = null;
        document.getElementById('tx-modal-title').innerText = 'Record DR Entry';
        document.getElementById('tx-modal-description').innerText = 'Add delivery receipt and deduct volume';
        document.getElementById('tx-submit-label').innerText = 'Process Deduction';
    });
}

async function submitTransactionEntry(e) {
    e.preventDefault();

    const client = getClient();
    if (!client) {
        window.showToast && window.showToast('Authentication service unavailable.', 'error');
        return;
    }

    const p = (window.permitteesData || []).find(x => String(x.id) === selectedPermitteeId);
    if (!p) return;

    const errEl = document.getElementById('tx-modal-error');
    errEl.classList.add('hidden');

    const volume = parseFloat(document.getElementById('tx-volume').value);
    if (!volume || volume <= 0) {
        errEl.innerText = '⚠ Volume must be greater than zero.';
        errEl.classList.remove('hidden');
        return;
    }

    const txMaterial = document.getElementById('tx-material').value;
    if (!txMaterial) {
        errEl.innerText = '⚠ Please select a Material Type.';
        errEl.classList.remove('hidden');
        return;
    }

    const txDate   = document.getElementById('tx-date').value;
    const txDrNo   = document.getElementById('tx-dr-no').value.trim();
    const txDrPieces = Number(document.getElementById('tx-dr-pieces').value);
    const txAmount = parseFloat(document.getElementById('tx-amount').value) || 0;
    const txOrNo   = document.getElementById('tx-or-no').value.trim();
    const txTruck  = document.getElementById('tx-truck-load').value.trim();

    if (!Number.isInteger(txDrPieces) || txDrPieces <= 0) {
        errEl.innerText = '⚠ DR pieces must be a whole number greater than zero.';
        errEl.classList.remove('hidden');
        return;
    }

    const { data: { session } } = await client.auth.getSession();
    const recordedBy = session?.user?.email || 'unknown';
    const wasEditing = Boolean(editingTransactionId);
    const rpcName = wasEditing ? 'update_transaction_entry' : 'record_transaction';
    const rpcArgs = {
        p_date:         txDate,
        p_dr_no:        txDrNo,
        p_dr_pieces:    txDrPieces,
        p_volume:       volume,
        p_amount:       txAmount,
        p_op_no:        txOrNo,
        p_truck_load:   txTruck,
        p_material:     txMaterial,
        p_recorded_by:  recordedBy
    };

    if (wasEditing) {
        rpcArgs.p_transaction_id = editingTransactionId;
    } else {
        rpcArgs.p_permittee_id = p.id;
    }

    const { data: newBalance, error } = await client.rpc(rpcName, rpcArgs);

    if (error) {
        errEl.innerText = '⚠ ' + (error.message || 'Transaction rejected.');
        errEl.classList.remove('hidden');
        return;
    }

    await reloadPermitteesFromDb();

    closeAddTransactionModal();
    document.getElementById('form-add-tx').reset();
    await loadPermitteeLedger(p.id);

    if (wasEditing) {
        window.showToast && window.showToast('Delivery receipt entry updated successfully.', 'success');
        return;
    }

    const fmt = window.formatNumber || ((n) => n);
    const balanceNum = Number(newBalance);
    if (balanceNum <= LOW_VOLUME_THRESHOLD) {
        window.showToast && window.showToast(
            `⚠ LOW BALANCE: ${p.name} now has only ${fmt(balanceNum)} cu.m remaining.`,
            'info'
        );
    } else {
        window.showToast && window.showToast('Delivery receipt recorded successfully.', 'success');
    }
}

// ------------------------------------------------------------
// Delete Transaction Modal (styled instead of window.confirm)
// ------------------------------------------------------------
function openDeleteTransactionModal(id) {
    const tx = annualTransactions.find(item => String(item.id) === String(id));
    if (!tx) {
        window.showToast && window.showToast('Transaction entry could not be found.', 'error');
        return;
    }

    pendingDeleteTransactionId = String(tx.id);
    const existing = document.getElementById('modal-delete-tx');
    if (existing) existing.remove();

    const esc = window.escapeHtml   || ((s) => s);
    const fmt = window.formatNumber || ((n) => n);

    const modalHTML = `
    <div id="modal-delete-tx" class="modal-overlay active" style="z-index:100;">
        <div class="modal-card bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
            <div class="px-5 py-4 border-b border-ink-100 flex items-center justify-between shrink-0">
                <div>
                    <h3 class="text-sm font-bold text-ink-900">Delete DR Entry?</h3>
                    <p class="text-[11px] text-ink-400 mt-0.5">This action cannot be undone</p>
                </div>
                <button type="button" onclick="closeDeleteTransactionModal()" class="modal-close-icon w-7 h-7 flex items-center justify-center text-ink-400 hover:text-ink-700 hover:bg-ink-100 rounded-lg transition">
                    <i class="fa-solid fa-xmark text-sm"></i>
                </button>
            </div>
            <div class="p-5 text-center">
                <div style="width:48px;height:48px;margin:0 auto 12px;border-radius:9999px;background:#fff1f2;display:flex;align-items:center;justify-content:center;">
                    <i class="fa-solid fa-trash-can" style="color:#f43f5e;font-size:1.05rem;"></i>
                </div>
                <p class="text-xs text-ink-600 leading-relaxed">
                    Delete <strong class="font-mono text-ink-900">DR #${esc(tx.drNo)}</strong>?
                </p>
                <p class="text-[11px] text-ink-500 mt-1.5 leading-relaxed">
                    The deducted volume of <strong class="text-rose-600">${fmt(tx.volume)} cu.m</strong>
                    will be restored to the permit balance.
                </p>
            </div>
            <div class="modal-actions">
                <button type="button" onclick="closeDeleteTransactionModal()" class="modal-btn modal-btn--cancel">
                    Cancel
                </button>
                <button type="button" id="delete-tx-confirm-btn" onclick="confirmDeleteTransaction()"
                        class="modal-btn modal-btn--danger">
                    <i class="fa-solid fa-trash text-[10px] mr-1"></i>
                    Delete Entry
                </button>
            </div>
        </div>
    </div>`;

    document.body.insertAdjacentHTML('beforeend', modalHTML);
    ensureAnnualModalStyles();

    const escHandler = (e) => {
        if (e.key === 'Escape') {
            closeDeleteTransactionModal();
            document.removeEventListener('keydown', escHandler);
        }
    };
    document.addEventListener('keydown', escHandler);
}

function closeDeleteTransactionModal() {
    const modal = document.getElementById('modal-delete-tx');
    if (!modal) return;
    modal.classList.remove('active');
    modal.classList.add('closing');
    setTimeout(() => {
        modal.remove();
        pendingDeleteTransactionId = null;
    }, 220);
}

async function confirmDeleteTransaction() {
    if (!pendingDeleteTransactionId) return;

    const client = getClient();
    if (!client) {
        window.showToast && window.showToast('Authentication service unavailable.', 'error');
        return;
    }

    const btn = document.getElementById('delete-tx-confirm-btn');
    const originalHTML = btn ? btn.innerHTML : 'Delete Entry';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = 'Deleting...';
    }

    const permitteeId = selectedPermitteeId;
    const { data: { session } } = await client.auth.getSession();
    const { error } = await client.rpc('delete_transaction_entry', {
        p_transaction_id: pendingDeleteTransactionId,
        p_recorded_by: session?.user?.email || 'unknown'
    });

    if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalHTML;
    }

    if (error) {
        window.showToast && window.showToast('Failed to delete DR entry: ' + (error.message || error.details), 'error');
        return;
    }

    closeDeleteTransactionModal();
    await reloadPermitteesFromDb();
    await loadPermitteeLedger(permitteeId);
    window.showToast && window.showToast('DR entry deleted and permit balance restored.', 'success');
}

// ------------------------------------------------------------
// Expose to HTML
// ------------------------------------------------------------
window.showListView               = showListView;
window.showLedgerView             = showLedgerView;
window.backToAnnualList           = backToAnnualList;
window.filterAnnualListTable      = filterAnnualListTable;
window.openAnnualLedgerById       = openAnnualLedgerById;
window.openAddTransactionModal    = openAddTransactionModal;
window.openEditTransactionModal   = openEditTransactionModal;
window.closeAddTransactionModal   = closeAddTransactionModal;
window.submitTransactionEntry     = submitTransactionEntry;
window.openDeleteTransactionModal = openDeleteTransactionModal;
window.closeDeleteTransactionModal= closeDeleteTransactionModal;
window.confirmDeleteTransaction   = confirmDeleteTransaction;
window.goToAnnualPage             = goToAnnualPage;
window.goToAnnualPrevPage         = goToAnnualPrevPage;
window.goToAnnualNextPage         = goToAnnualNextPage;
window.fillRemainingVolume        = fillRemainingVolume;
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import SearchBox from '@/components/SearchBox.vue';
import { api, ApiError } from '@/lib/api';
import { matchesQuery } from '@/lib/search';
import type { StaffMember, UserRole } from '@/lib/types';
import StaffModal from './StaffModal.vue';

const staff = ref<StaffMember[]>([]);
const creatableRoles = ref<UserRole[]>([]);
const search = ref('');
const showInactive = ref(false);
const modal = ref<{ staff: StaffMember | null } | null>(null);
const invite = ref<{ name: string; link: string; expiresAt: string } | null>(null);
const copied = ref(false);
const busyId = ref('');
const toast = ref<{ ok: boolean; text: string } | null>(null);
let toastTimer: number | undefined;

const say = (ok: boolean, text: string) => {
  toast.value = { ok, text };
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.value = null), 4000);
};
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');
const ROLE_LABEL: Record<UserRole, string> = { OWNER: 'Owner', ADMIN: 'Admin', MANAGER: 'Manager', CASHIER: 'Cashier', STAFF: 'Staff' };
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

const shown = computed(() =>
  staff.value.filter((s) => (showInactive.value || s.isActive) && matchesQuery(search.value, s.displayName, s.username ?? '', ROLE_LABEL[s.role])),
);
const inactiveCount = computed(() => staff.value.filter((s) => !s.isActive).length);

async function load() {
  try {
    const r = await api<{ staff: StaffMember[]; creatableRoles: UserRole[] }>('/admin/staff');
    staff.value = r.staff;
    creatableRoles.value = r.creatableRoles;
  } catch (e) {
    say(false, msg(e));
  }
}
onMounted(load);

function replace(s: StaffMember) {
  const i = staff.value.findIndex((x) => x.id === s.id);
  if (i >= 0) staff.value[i] = s;
  else staff.value.push(s);
}
function saved(s: StaffMember, created: boolean) {
  replace(s);
  modal.value = null;
  say(true, created ? `${s.displayName} added${s.role === 'STAFF' ? ': now send them an invite to link LINE' : ''}` : `${s.displayName} saved`);
}

async function makeInvite(s: StaffMember) {
  busyId.value = s.id;
  try {
    const r = await api<{ link: string; expiresAt: string; staff: StaffMember }>(`/admin/staff/${s.id}/invite`, { method: 'POST' });
    replace(r.staff);
    copied.value = false;
    invite.value = { name: s.displayName, link: r.link, expiresAt: r.expiresAt };
  } catch (e) {
    say(false, msg(e));
  } finally {
    busyId.value = '';
  }
}
async function unlink(s: StaffMember) {
  const what = s.lineLinked ? `Unlink the LINE account of ${s.displayName}? They will stop receiving LINE messages and must use a new invite to link again.` : `Cancel the open invite for ${s.displayName}?`;
  if (!window.confirm(what)) return;
  busyId.value = s.id;
  try {
    replace((await api<{ staff: StaffMember }>(`/admin/staff/${s.id}/unlink`, { method: 'POST' })).staff);
    say(true, s.lineLinked ? 'LINE account unlinked' : 'Invite cancelled');
  } catch (e) {
    say(false, msg(e));
  } finally {
    busyId.value = '';
  }
}
async function copy() {
  if (!invite.value) return;
  try {
    await navigator.clipboard.writeText(invite.value.link);
    copied.value = true;
  } catch {
    copied.value = false; // the link is also in the box: select it by hand
  }
}
</script>

<template>
  <section class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="Staff accounts">
    <div class="flex flex-wrap items-end justify-between gap-gutter-md">
      <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Accounts &amp; LINE</span><h2 class="font-headline text-headline-md uppercase">Staff</h2></div>
      <button type="button" class="min-h-[44px] px-gutter-lg rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md" @click="modal = { staff: null }">+ Add staff</button>
    </div>
    <p class="font-body text-body-sm text-dark-on-surface-variant">To receive new-order messages in LINE, a staff member links their LINE once: tap <strong>Invite</strong>, send them the link, they open it in LINE and tap the button. Each link works once and expires in 24 hours.</p>
    <div class="flex flex-wrap items-center gap-gutter-md">
      <div class="flex-1 min-w-[240px]"><SearchBox v-model="search" placeholder="Search name or username…" label="Search staff" /></div>
      <label v-if="inactiveCount" class="flex items-center gap-gutter-sm min-h-[44px]"><input v-model="showInactive" type="checkbox" class="w-5 h-5 accent-[#FFD000]" /><span class="font-label text-label-md">Show {{ inactiveCount }} inactive</span></label>
    </div>
    <div class="overflow-x-auto">
      <table class="w-full text-left">
        <thead><tr class="font-label text-label-sm text-dark-on-surface-variant uppercase border-b border-dark-outline-variant"><th class="pb-gutter-sm">Name</th><th class="pb-gutter-sm">Role</th><th class="pb-gutter-sm">LINE</th><th class="pb-gutter-sm text-right">Actions</th></tr></thead>
        <tbody>
          <tr v-for="s in shown" :key="s.id" class="border-b border-dark-outline-variant" :class="s.isActive ? '' : 'opacity-60'">
            <td class="py-gutter-sm pr-gutter-sm"><span class="font-title text-title-md">{{ s.displayName }}</span><span v-if="s.isSelf" class="ml-gutter-xs font-label text-label-sm text-dark-on-surface-variant uppercase">(you)</span><span v-if="!s.isActive" class="ml-gutter-xs font-label text-label-sm text-danger uppercase">inactive</span><br /><span class="font-body text-body-sm text-dark-on-surface-variant">{{ s.username ? `@${s.username}` : 'LINE sign-in only' }}</span></td>
            <td class="py-gutter-sm pr-gutter-sm font-label text-label-md">{{ ROLE_LABEL[s.role] }}</td>
            <td class="py-gutter-sm pr-gutter-sm font-label text-label-md">
              <span v-if="s.lineLinked" class="text-success">Linked{{ s.lineLinkedAt ? ` · ${when(s.lineLinkedAt)}` : '' }}</span>
              <span v-else-if="s.invitePendingUntil" class="text-warning">Invite sent · until {{ when(s.invitePendingUntil) }}</span>
              <span v-else class="text-dark-on-surface-variant">Not linked</span>
            </td>
            <td class="py-gutter-sm text-right">
              <div v-if="s.editable" class="flex flex-wrap justify-end gap-gutter-xs">
                <button v-if="s.isActive && !s.lineLinked" type="button" :disabled="busyId === s.id" class="min-h-[40px] px-gutter-md rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md disabled:opacity-60" @click="makeInvite(s)">{{ s.invitePendingUntil ? 'New invite' : 'Invite' }}</button>
                <button v-if="s.lineLinked || s.invitePendingUntil" type="button" :disabled="busyId === s.id" class="min-h-[40px] px-gutter-md rounded-full border border-dark-outline-variant font-label text-label-md disabled:opacity-60" @click="unlink(s)">{{ s.lineLinked ? 'Unlink' : 'Cancel invite' }}</button>
                <button type="button" class="min-h-[40px] px-gutter-md rounded-full border border-dark-outline-variant font-label text-label-md" @click="modal = { staff: s }">Edit</button>
              </div>
              <span v-else class="font-body text-body-sm text-dark-on-surface-variant">Read only</span>
            </td>
          </tr>
          <tr v-if="!shown.length"><td colspan="4" class="py-gutter-xl text-center text-dark-on-surface-variant">{{ search ? `No staff matches “${search}”.` : 'No staff yet.' }}</td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <StaffModal v-if="modal" :staff="modal.staff" :creatable-roles="creatableRoles" @close="modal = null" @saved="saved" />

  <div v-if="invite" class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="invite = null"></div>
    <div role="dialog" aria-modal="true" class="relative w-full max-w-md p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md">
      <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">LINE invite</span><h2 class="font-headline text-headline-md uppercase">{{ invite.name }}</h2></div>
      <p class="font-body text-body-md text-dark-on-surface-variant">Send this link to {{ invite.name }} (in a private LINE chat). They open it on their phone in LINE and tap the button. It works once and expires {{ when(invite.expiresAt) }} (Bangkok).</p>
      <input readonly :value="invite.link" class="min-h-[44px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant font-body text-body-sm" @focus="($event.target as HTMLInputElement).select()" />
      <p class="font-body text-body-sm text-warning">Anyone who opens this link first can link their LINE to this account: do not post it in a group chat. This is the only time it is shown; use “New invite” to make another.</p>
      <div class="flex justify-end gap-gutter-sm">
        <button type="button" class="min-h-[44px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="invite = null">Close</button>
        <button type="button" class="min-h-[44px] px-gutter-lg rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md" @click="copy">{{ copied ? 'Copied ✓' : 'Copy link' }}</button>
      </div>
    </div>
  </div>

  <div v-if="toast" role="status" class="fixed bottom-gutter-lg left-1/2 -translate-x-1/2 z-50 px-gutter-lg py-gutter-sm rounded-full font-label text-label-md" :class="toast.ok ? 'bg-success text-on-success' : 'bg-danger text-on-danger'">{{ toast.text }}</div>
</template>

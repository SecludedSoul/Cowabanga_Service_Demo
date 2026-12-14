<script setup lang="ts">
import { computed, ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import { useScrollLock } from '@/lib/scrollLock';
import type { StaffMember, UserRole } from '@/lib/types';

/** Create (staff = null) or edit a staff account. STAFF use LINE only; CASHIER / MANAGER also need a username and password. */
const props = defineProps<{ staff: StaffMember | null; creatableRoles: UserRole[] }>();
const emit = defineEmits<{ close: []; saved: [staff: StaffMember, created: boolean] }>();
useScrollLock();

const ROLE_LABEL: Partial<Record<UserRole, string>> = { STAFF: 'Staff (kitchen / floor, signs in with LINE)', CASHIER: 'Cashier (POS, username + PIN)', MANAGER: 'Manager (dashboard, schedule)' };
const field = 'min-h-[44px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none';

const form = ref({
  displayName: props.staff?.displayName ?? '',
  role: (props.staff?.role ?? 'STAFF') as UserRole,
  username: props.staff?.username ?? '',
  password: '',
  pin: '',
  isActive: props.staff?.isActive ?? true,
});
const busy = ref(false);
const error = ref('');

const roles = computed(() => (props.staff && !props.creatableRoles.includes(props.staff.role) ? [props.staff.role] : props.creatableRoles));
const needsLogin = computed(() => form.value.role !== 'STAFF');
const usernameLocked = computed(() => !!props.staff?.username);

async function save() {
  busy.value = true;
  error.value = '';
  const f = form.value;
  try {
    if (!props.staff) {
      const body = { displayName: f.displayName, role: f.role, ...(needsLogin.value ? { username: f.username, password: f.password, ...(f.pin ? { pin: f.pin } : {}) } : {}) };
      const r = await api<{ staff: StaffMember }>('/admin/staff', { body });
      emit('saved', r.staff, true);
    } else {
      const body: Record<string, unknown> = { displayName: f.displayName, role: f.role, isActive: f.isActive };
      if (needsLogin.value && !usernameLocked.value && f.username) body.username = f.username;
      if (needsLogin.value && f.password) body.password = f.password;
      if (needsLogin.value && f.pin) body.pin = f.pin;
      const r = await api<{ staff: StaffMember }>(`/admin/staff/${props.staff.id}`, { method: 'PATCH', body });
      emit('saved', r.staff, false);
    }
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not reach the server';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <form role="dialog" aria-modal="true" class="relative w-full max-w-md max-h-[92vh] overflow-y-auto p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md" @submit.prevent="save">
      <div class="flex flex-col">
        <span class="font-label text-label-sm text-brand-yellow uppercase">{{ staff ? 'Edit staff member' : 'Add staff member' }}</span>
        <h2 class="font-headline text-headline-md uppercase">{{ staff?.displayName ?? 'New staff member' }}</h2>
      </div>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Display name</span><input v-model="form.displayName" required maxlength="60" :class="field" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Role</span>
        <select v-model="form.role" :disabled="staff?.isSelf" :class="field"><option v-for="r in roles" :key="r" :value="r">{{ ROLE_LABEL[r] ?? r }}</option></select>
      </label>
      <template v-if="needsLogin">
        <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Username</span>
          <input v-model="form.username" :required="!staff" :disabled="usernameLocked" autocapitalize="none" autocomplete="off" maxlength="30" placeholder="e.g. ploy" :class="field" />
          <span v-if="usernameLocked" class="font-body text-body-sm text-dark-on-surface-variant">The username cannot be changed.</span>
        </label>
        <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">{{ staff?.hasPassword ? 'New password (leave empty to keep)' : 'Password (8+ characters)' }}</span>
          <input v-model="form.password" type="password" :required="!staff || !staff.hasPassword" minlength="8" maxlength="100" autocomplete="new-password" :class="field" />
        </label>
        <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">{{ staff?.hasPin ? 'New PIN (leave empty to keep)' : 'PIN for quick sign-in (optional, 4-8 digits)' }}</span>
          <input v-model="form.pin" inputmode="numeric" pattern="\d{4,8}" maxlength="8" autocomplete="off" :class="field" />
        </label>
      </template>
      <p v-else class="font-body text-body-sm text-dark-on-surface-variant">Staff sign in with their LINE account only. After saving, use <strong>Invite</strong> to send them the link that connects their LINE.</p>
      <label v-if="staff && !staff.isSelf" class="flex items-start gap-gutter-sm min-h-[44px]"><input v-model="form.isActive" type="checkbox" class="mt-1 w-5 h-5 accent-[#FFD000]" /><span class="flex flex-col"><span class="font-label text-label-md">Active</span><span class="font-body text-body-sm text-dark-on-surface-variant">Untick to switch the account off (nobody is ever deleted: their orders and shifts stay).</span></span></label>
      <p v-if="error" role="alert" class="text-danger font-label text-label-md">{{ error }}</p>
      <div class="flex justify-end gap-gutter-sm">
        <button type="button" class="min-h-[44px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="emit('close')">Cancel</button>
        <button type="submit" :disabled="busy" class="min-h-[44px] px-gutter-lg rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md disabled:opacity-60">{{ busy ? 'Saving…' : 'Save' }}</button>
      </div>
    </form>
  </div>
</template>

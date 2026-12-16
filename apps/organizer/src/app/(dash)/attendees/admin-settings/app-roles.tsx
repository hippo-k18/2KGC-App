'use client';

import { useActionState, useState } from 'react';
import { APP_ROLES, APP_ROLE_LABEL, appRolesIn, type AppPerson } from '@/lib/app-roles-core';
import { Field, FormBanner, SubmitButton } from '../../form';
import { Table } from '../../ui';
import {
  searchAppPeopleAction,
  setAppRoleAction,
  type AppRoleSearchState,
  type AppRoleState,
} from './app-roles-actions';

/** Search the app's people by name or email, with the role buttons on each result. */
export function AppRoleSearch() {
  const [state, action] = useActionState<AppRoleSearchState, FormData>(searchAppPeopleAction, {});
  return (
    <div>
      <form action={action} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field
          name="q"
          label="Name or email"
          autoComplete="off"
          maxLength={120}
          defaultValue={state.q ?? ''}
          groupStyle={{ marginBottom: 0, minWidth: 260 }}
        />
        <SubmitButton pendingLabel="Searching…">Search</SubmitButton>
      </form>
      <FormBanner state={{ error: state.error }} style={{ marginTop: 12 }} />
      {state.people && (
        <div style={{ marginTop: 16 }}>
          <AppPeopleTable people={state.people} empty="Nobody matches." />
        </div>
      )}
    </div>
  );
}

/** One row per person: who, what they hold in the app, and the buttons. */
export function AppPeopleTable({ people, empty }: { people: AppPerson[]; empty: string }) {
  // Roles after a change made on this table, by uid, so the row reads right
  // at once without searching again.
  const [changed, setChanged] = useState<Record<string, string[]>>({});
  return (
    <Table
      cols={[
        { key: 'p', label: 'Person', className: 'cell-md' },
        { key: 'r', label: 'In the app', className: 'cell-fill' },
        { key: 'a', label: 'Change', className: 'cell-md' },
      ]}
      empty={empty}
      rows={people.map((p) => {
        const id = p.uid ?? p.email;
        const roles = (p.uid && changed[p.uid]) || p.roles;
        return [
          <span key={`p-${id}`}>
            <strong>{p.name || p.email}</strong>
            {p.name ? (
              <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                {p.email}
              </span>
            ) : null}
          </span>,
          // Keyed on the person: the table keys rows by position, and a row
          // that moves would otherwise keep another person's roles.
          <PersonRoles key={`r-${id}`} roles={roles} profileDiffers={p.profileDiffers && !(p.uid && changed[p.uid])} />,
          p.blocked || !p.uid ? (
            <span key={`a-${id}`} className="muted" style={{ fontSize: 12 }}>
              {p.blocked}
            </span>
          ) : (
            <RoleButtons
              key={`a-${id}`}
              uid={p.uid}
              email={p.email}
              roles={roles}
              onChange={(next) => setChanged((c) => ({ ...c, [p.uid as string]: next }))}
            />
          ),
        ];
      })}
    />
  );
}

function PersonRoles({ roles, profileDiffers }: { roles: string[]; profileDiffers: boolean }) {
  const held = appRolesIn(roles);
  return (
    <span>
      {held.length ? held.map((r) => APP_ROLE_LABEL[r]).join(', ') : 'Attendee'}
      {profileDiffers && (
        <span className="muted" style={{ display: 'block', fontSize: 12 }}>
          Their profile says otherwise. Make or remove the role again to line them up.
        </span>
      )}
    </span>
  );
}

function RoleButtons({
  uid,
  email,
  roles,
  onChange,
}: {
  uid: string;
  email: string;
  roles: string[];
  onChange: (roles: string[]) => void;
}) {
  const [state, action] = useActionState<AppRoleState, FormData>(async (prev, formData) => {
    const next = await setAppRoleAction(prev, formData);
    if (next.ok && next.roles) onChange(next.roles);
    return next;
  }, {});
  return (
    <form action={action} style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
      <input type="hidden" name="uid" value={uid} />
      <input type="hidden" name="email" value={email} />
      <FormBanner state={state} style={{ marginBottom: 4 }} />
      {APP_ROLES.map((role) => {
        const has = roles.includes(role);
        return (
          <button
            key={role}
            type="submit"
            name="change"
            value={`${has ? 'revoke' : 'grant'}:${role}`}
            className="linkish"
            style={{ ...linkButton, ...(has ? { color: 'var(--danger)' } : {}) }}
          >
            {has ? `Remove ${APP_ROLE_LABEL[role]}` : `Make ${APP_ROLE_LABEL[role]}`}
          </button>
        );
      })}
    </form>
  );
}

const linkButton = {
  background: 'none',
  border: 0,
  padding: 0,
  cursor: 'pointer',
  font: 'inherit',
  textAlign: 'left',
} as const;

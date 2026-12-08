'use client';

import type { ActionReceipt } from 'nb-schemas';
import type { JsonData } from 'nb-schemas/src/common';
import { ActionKind } from 'nb-types';

import { Copy } from '@/components/copy';
import { AccountLink, Link } from '@/components/link';
import { QuantumSafeBadge } from '@/components/quantum-safe-badge';
import { useLocale } from '@/hooks/use-locale';
import { NearCircle } from '@/icons/near-circle';
import { nearFormat } from '@/lib/format';
import type { NearPrice } from '@/lib/txn';
import { Badge } from '@/ui/badge';

import { NearFiat } from '../near-fiat';

type Props = {
  action: ActionReceipt;
  full?: boolean;
  hideCopy?: boolean;
  nearPrice?: NearPrice | null;
  receiver: string;
  signer: string;
};

export const argsRecord = (args: JsonData): Record<string, JsonData> =>
  args !== null && typeof args === 'object' && !Array.isArray(args)
    ? (args as Record<string, JsonData>)
    : {};

export const Action = ({
  action,
  full = true,
  hideCopy = false,
  nearPrice,
  receiver,
  signer,
}: Props) => {
  const { t } = useLocale('txns');
  const args = argsRecord(action.args);

  if (action.action === ActionKind.EXTERNAL_CALL) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.externalCall')}{' '}
        <Badge variant="blue">
          <code>{action.method || '__external_call'}</code>
        </Badge>{' '}
        {t('actions.on')}{' '}
        <AccountLink
          account={receiver}
          hideCopy={hideCopy}
          textClassName="max-w-32 sm:max-w-40"
        />
      </span>
    );
  }

  if (action.action === ActionKind.FUNCTION_CALL) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {full ? (
          <>
            {t('actions.call')}{' '}
            <Badge variant="blue">
              <code>{action.method || 'method'}</code>
            </Badge>{' '}
            {t('actions.by')}{' '}
            <AccountLink
              account={signer}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />{' '}
            {t('actions.on')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        ) : (
          <>
            {t('actions.calledMethod')}{' '}
            <Badge variant="blue">
              <code>{action.method || 'method'}</code>
            </Badge>{' '}
            {t('actions.inContract')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.TRANSFER) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.transfer')} <NearCircle className="size-4" />
        {nearFormat(String(args.deposit ?? 0))}
        {Number(args.deposit ?? 0) > 0 && (
          <NearFiat amount={String(args.deposit)} price={nearPrice} />
        )}
        {full && (
          <>
            {' '}
            {t('actions.from')}{' '}
            <AccountLink
              account={signer}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />{' '}
            {t('actions.to')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.STAKE) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.stake')} <NearCircle className="size-4" />
        {nearFormat(String(args.stake ?? 0))}
        {Number(args.stake ?? 0) > 0 && (
          <NearFiat amount={String(args.stake)} price={nearPrice} />
        )}
        {full && (
          <>
            {' '}
            {t('actions.to')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />{' '}
            {t('actions.by')}{' '}
            <AccountLink
              account={signer}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.DEPLOY_CONTRACT) {
    const codeHash =
      typeof args.code_hash === 'string' ? args.code_hash : undefined;
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.deployContract')}
        {codeHash && (
          <>
            <Badge variant="gray">
              <code className="max-w-32 truncate sm:max-w-40">{codeHash}</code>
            </Badge>
            <Copy className="text-muted-foreground" text={codeHash} />
          </>
        )}
        {full && (
          <>
            {' '}
            {t('actions.to')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (
    action.action === ActionKind.DEPLOY_GLOBAL_CONTRACT ||
    action.action === ActionKind.DEPLOY_GLOBAL_CONTRACT_BY_ACCOUNT_ID ||
    action.action === ActionKind.USE_GLOBAL_CONTRACT ||
    action.action === ActionKind.USE_GLOBAL_CONTRACT_BY_ACCOUNT_ID
  ) {
    // The first three carry a code_hash; the fourth (USE_..._BY_ACCOUNT_ID)
    // carries an account_id instead — the guard naturally skips that case.
    const codeHash =
      typeof args.code_hash === 'string' ? args.code_hash : undefined;
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.deployGlobalContract')}
        {codeHash && (
          <>
            <Badge variant="gray">
              <code className="max-w-32 truncate sm:max-w-40">{codeHash}</code>
            </Badge>
            <Copy className="text-muted-foreground" text={codeHash} />
          </>
        )}
        {full && (
          <>
            {' '}
            {t('actions.to')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.CREATE_ACCOUNT) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.createAccount')}
        {full && (
          <>
            {' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.DETERMINISTIC_STATE_INIT) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.createDeterministicAccount')}
        {full && (
          <>
            {' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.UNIVERSAL_STATE_INIT) {
    const code = argsRecord(args.code ?? null);
    const codeHash = typeof code.hash === 'string' ? code.hash : undefined;
    const codeAccount =
      typeof code.account_id === 'string' ? code.account_id : undefined;
    const deposit = String(args.deposit ?? 0);

    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.createUniversalAccount')}
        {full && (
          <>
            {' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
        {codeHash && (
          <>
            <Badge variant="gray">
              <code className="max-w-32 truncate sm:max-w-40">{codeHash}</code>
            </Badge>
            <Copy className="text-muted-foreground" text={codeHash} />
          </>
        )}
        {codeAccount && (
          <AccountLink
            account={codeAccount}
            hideCopy={hideCopy}
            textClassName="max-w-32 sm:max-w-40"
          />
        )}
        {Number(deposit) > 0 && (
          <>
            <NearCircle className="size-4" />
            {nearFormat(deposit)}
          </>
        )}
      </span>
    );
  }

  if (
    action.action === ActionKind.TRANSFER_TO_GAS_KEY ||
    action.action === ActionKind.WITHDRAW_FROM_GAS_KEY
  ) {
    const withdraw = action.action === ActionKind.WITHDRAW_FROM_GAS_KEY;
    const publicKey = String(args.public_key ?? '');
    const amount = String(withdraw ? (args.amount ?? 0) : (args.deposit ?? 0));

    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {withdraw ? t('actions.withdrawFromGasKey') : t('actions.fundGasKey')}{' '}
        <QuantumSafeBadge publicKey={publicKey} />
        <Link
          className="max-w-32 truncate text-link sm:max-w-40"
          href={`/address/${receiver}/keys`}
        >
          {publicKey}
        </Link>
        <Copy className="text-muted-foreground" text={publicKey} />
        <NearCircle className="size-4" />
        {nearFormat(amount)}
        {Number(amount) > 0 && <NearFiat amount={amount} price={nearPrice} />}
        {full && (
          <>
            {' '}
            {t('actions.for')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.DELETE_ACCOUNT) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.deleteAccount')}
        {full && (
          <>
            {' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.DELEGATE_ACTION) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.delegate')}
        {full && (
          <>
            {' '}
            {t('actions.for')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.ADD_KEY) {
    const permission = argsRecord(
      argsRecord(args.access_key ?? null).permission ?? null,
    );
    const isGasKey = String(permission.permission_kind ?? '').startsWith(
      'GAS_KEY_',
    );

    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.addKey')}{' '}
        {isGasKey && <Badge variant="gray">{t('actions.gasKey')}</Badge>}
        <QuantumSafeBadge publicKey={String(args.public_key ?? '')} />
        <Link
          className="max-w-32 truncate text-link sm:max-w-40"
          href={`/address/${receiver}/keys`}
        >
          {String(args.public_key ?? '')}
        </Link>
        <Copy
          className="text-muted-foreground"
          text={String(args.public_key ?? '')}
        />
        {full && (
          <>
            {' '}
            {t('actions.for')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  if (action.action === ActionKind.DELETE_KEY) {
    return (
      <span className="flex flex-wrap items-center gap-1 text-body-sm">
        {t('actions.deleteKey')}{' '}
        <QuantumSafeBadge publicKey={String(args.public_key ?? '')} />
        <Link
          className="max-w-32 truncate text-link sm:max-w-40"
          href={`/address/${receiver}/keys`}
        >
          {String(args.public_key ?? '')}
        </Link>
        <Copy
          className="text-muted-foreground"
          text={String(args.public_key ?? '')}
        />
        {full && (
          <>
            {' '}
            {t('actions.from')}{' '}
            <AccountLink
              account={receiver}
              hideCopy={hideCopy}
              textClassName="max-w-32 sm:max-w-40"
            />
          </>
        )}
      </span>
    );
  }

  return (
    <span className="text-body-sm text-muted-foreground">{action.action}</span>
  );
};

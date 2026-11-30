import React, { useState } from 'react';
import { mecErrorText } from '../../../hooks/mec/mecError';
import { useT } from '../../../i18n';
import { mecPost } from '../../../hooks/mec/useMecApi';
import { Tenant } from '../../../types/mec';
import InitialCredentials, { BootstrapCredentials } from '../InitialCredentials';
import Step1Basic from './Step1Basic';
import Step2Node from './Step2Node';
import Step3Quota from './Step3Quota';
import Step4Options from './Step4Options';
import {
  initialState,
  toRequestBody,
  validateStep1,
  validateStep2,
  validateStep3,
  WizardState,
} from './WizardState';

interface Props {
  onCreated: () => void | Promise<void>;
  onCancel: () => void;
}

export default function TenantWizard({ onCreated, onCancel }: Props) {
  const { t } = useT();
  const [step, setStep] = useState(1);
  const [state, setState] = useState<WizardState>(initialState());
  const [err, setErr] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<BootstrapCredentials | null>(null);
  const [busy, setBusy] = useState(false);

  const next = () => {
    const validate = [validateStep1, validateStep2, validateStep3][step - 1];
    const msg = validate ? validate(state) : null;
    if (msg) {
      setErr(t(msg));
      return;
    }
    setErr(null);
    setStep(step + 1);
  };

  const back = () => {
    setErr(null);
    setStep(step - 1);
  };

  const submit = async () => {
    const msg =
      validateStep1(state) ||
      validateStep2(state) ||
      validateStep3(state);
    if (msg) {
      setErr(t(msg));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await mecPost<Tenant & { initial_credentials?: BootstrapCredentials }>(
        '/api/mec/v1/tenants',
        toRequestBody(state),
      );
      if (res.error) {
        setErr(res.error.message);
        return;
      }
      if (res.data?.initial_credentials) setCredentials(res.data.initial_credentials);
      else await onCreated();
    } catch (e) {
      setErr(mecErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  if (credentials) return <InitialCredentials credentials={credentials} onDone={() => { setCredentials(null); onCreated(); }} />;

  return (
    <form
      className="panel-card"
      style={{ marginBottom: '16px' }}
      onSubmit={(e) => e.preventDefault()}
    >
      <div
        style={{
          display: 'flex',
          gap: '4px',
          marginBottom: '16px',
          fontSize: '12px',
          color: 'var(--text-secondary)',
        }}
      >
        {[1, 2, 3, 4].map((s) => (
          <div
            key={s}
            style={{
              flex: 1,
              padding: '6px',
              textAlign: 'center',
              background: s === step ? 'var(--info)' : s < step ? 'var(--success-soft)' : 'var(--track)',
              color: s === step ? 'var(--on-accent)' : 'var(--text)',
              borderRadius: '3px',
              fontWeight: s === step ? 600 : 400,
            }}
          >
            {s}. {t(['mec.wizard.step.basic', 'mec.wizard.step.node', 'mec.wizard.step.quota', 'mec.wizard.step.options'][s - 1])}
          </div>
        ))}
      </div>

      {step === 1 && <Step1Basic state={state} setState={setState} />}
      {step === 2 && <Step2Node state={state} setState={setState} />}
      {step === 3 && <Step3Quota state={state} setState={setState} />}
      {step === 4 && <Step4Options state={state} setState={setState} />}

      {err && <div className="panel-error" style={{ marginTop: '12px' }}>{err}</div>}

      <div style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {t('mec.wizard.cancel')}
        </button>
        <div style={{ flex: 1 }} />
        {step > 1 && (
          <button type="button" className="btn btn-secondary" onClick={back}>
            {t('mec.wizard.prev')}
          </button>
        )}
        {step < 4 && (
          <button type="button" className="btn btn-primary" onClick={next}>
            {t('mec.wizard.next')}
          </button>
        )}
        {step === 4 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={submit}
          >
            {busy ? t('mec.wizard.creating') : t('mec.wizard.create')}
          </button>
        )}
      </div>
    </form>
  );
}

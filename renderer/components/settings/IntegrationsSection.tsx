import React, { useState } from 'react';
import NotionIcon from '../NotionIcon';
import { PasswordField, TextField, Switch } from '../ui/index';
import { SettingsGroup, SettingRow, KeyGuide, TestAction, ExternalLink } from './SettingsParts';
import CalendarsCard from './calendars/CalendarsCard';
import { errorMessage } from '../../lib/errors';
import type { FormChange, SettingsForm } from './types';
import type { NotionTestResult, Outcome } from '@shared';

type NotionOutcome = Outcome<NotionTestResult>;

function notionSuccessLabel(result: NotionOutcome | null) {
  if (!result?.success) return 'Notion connected';
  if (result.type === 'page') return 'Notion page connected';
  if (result.type === 'database') return 'Notion database connected';
  return 'Notion connected';
}

interface IntegrationsSectionProps {
  form: SettingsForm;
  onChange: FormChange;
}

export default function IntegrationsSection({ form, onChange }: IntegrationsSectionProps) {
  const [testingNotion, setTestingNotion] = useState(false);
  const [notionResult, setNotionResult] = useState<NotionOutcome | null>(null);

  const handleNotionChange: FormChange = (key, val) => {
    setNotionResult(null);
    onChange(key, val);
  };

  const handleTestNotion = async () => {
    setTestingNotion(true);
    setNotionResult(null);
    try {
      const result = await window.meetmind.notion.testConnection(form.notionApiKey, form.notionDatabaseId);
      setNotionResult(result);
    } catch (err) {
      setNotionResult({ success: false, error: errorMessage(err) });
    } finally {
      setTestingNotion(false);
    }
  };

  return (
    <div className="space-y-24">
      <CalendarsCard />

      <SettingsGroup
        title="Notion"
        description="Sync meeting notes into a Notion database or as child pages under any page."
        icon={<NotionIcon size={20} />}
        aside={<ExternalLink href="https://www.notion.so/profile/integrations">Create integration</ExternalLink>}
      >
        <div className="space-y-16">
          <PasswordField
            id="notion-key"
            label="Integration secret / API key"
            value={form.notionApiKey || ''}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleNotionChange('notionApiKey', e.target.value)}
            placeholder="secret_..."
          />
          <KeyGuide provider="notion" title="How to connect Notion" />
        </div>

        <TextField
          id="notion-target"
          label="Parent page or database ID"
          hint={'Paste the 32-character ID or full Notion URL. Connect the MeetMind integration from the page or database "..." menu first.'}
          value={form.notionDatabaseId || ''}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleNotionChange('notionDatabaseId', e.target.value.trim())}
          placeholder="Page ID, database ID, or full Notion URL"
        />

        <SettingRow
          label="Upload transcript"
          description="Include the full transcript as a collapsible section. Notes and summaries are always uploaded."
          htmlFor="notion-upload-transcript"
        >
          <Switch
            id="notion-upload-transcript"
            label="Upload transcript to Notion"
            checked={!!form.notionUploadTranscript}
            onChange={(v: boolean) => onChange('notionUploadTranscript', v)}
          />
        </SettingRow>

        <TestAction
          onClick={handleTestNotion}
          testing={testingNotion}
          label="Test Notion connection"
          result={notionResult}
          successLabel={notionSuccessLabel(notionResult)}
        />
      </SettingsGroup>
    </div>
  );
}

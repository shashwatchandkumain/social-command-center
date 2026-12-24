import {
  composeInstagramCaption,
  INSTAGRAM_LIMITS,
  INSTAGRAM_MEDIA_TYPE_LABEL,
  isYoutubeShort,
  parseHashtags,
  YOUTUBE_CATEGORIES,
  YOUTUBE_LIMITS,
  youtubeTagLength,
  type AccountDto,
  type InstagramMediaType,
  type MediaDto,
  type PrivacyStatus,
} from '@scc/shared';
import { Copy, Globe, Link2, Lock } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input, Segmented, Select, SwitchRow, Textarea } from '@/components/ui/fields.tsx';
import { Notice } from '@/components/ui/misc.tsx';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/overlays.tsx';
import { cn } from '@/lib/cn.ts';
import { CoverField } from './cover-field.tsx';
import { ReuseMenu } from './reuse-menu.tsx';
import type { AccountDraft, Issue } from './state.ts';
import { TagInput } from './tag-input.tsx';

const parseTags = (text: string) => text.split(/[,\n]/).map((t) => t.replace(/^#/, '').trim()).filter(Boolean);
const chars = (s: string) => [...s].length;
const Counter = ({ used, max }: { used: number; max: number }) => <span className={cn(used > max && 'font-medium text-bad', used > max * 0.9 && used <= max && 'text-busy')}>{used.toLocaleString('en-IN')} / {max.toLocaleString('en-IN')}</span>;

export interface EditorProps {
  account: AccountDto;
  draft: AccountDraft;
  media: MediaDto | null;
  issues: Issue[];
  others: AccountDto[];
  onChange: (patch: Partial<AccountDraft>) => void;
  onCopyFrom: (accountId: string) => void;
  onApplyTo: (accountIds: string[]) => void;
}

export function AccountEditor(p: EditorProps) {
  const { account, draft: d, issues } = p;
  const youtube = account.platform === 'youtube';
  const error = (field: Issue['field']) => issues.find((i) => i.field === field && i.severity === 'error')?.message;
  const accountError = error('account');
  const twins = p.others.filter((o) => o.platform === account.platform);
  const manual = d.publishMethod === 'manual';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          size="sm"
          label="How to publish"
          value={d.publishMethod}
          onChange={(publishMethod) => p.onChange({ publishMethod })}
          options={[{ value: 'auto', label: 'Publish automatically' }, { value: 'manual', label: 'Remind me' }]}
        />
        <div className="flex gap-1.5">
          <ReuseMenu
            platform={account.platform}
            current={{ title: d.title, caption: d.caption, tags: youtube ? d.tags : d.hashtags }}
            onUse={(t) => p.onChange({ ...(youtube && t.title ? { title: t.title.slice(0, YOUTUBE_LIMITS.titleChars) } : {}), ...(t.caption ? { caption: t.caption } : {}), ...(t.tags.length ? (youtube ? { tags: t.tags } : { hashtags: t.tags }) : {}) })}
          />
          {p.others.length > 0 && (
            <Menu>
              <MenuTrigger asChild>
                <Button size="xs">
                  <Copy /> Copy
                </Button>
              </MenuTrigger>
              <MenuContent>
                <MenuLabel>Copy text from</MenuLabel>
                {p.others.map((o) => (
                  <MenuItem key={o.id} onSelect={() => p.onCopyFrom(o.id)}>
                    <PlatformIcon platform={o.platform} slot={o.slot} className={o.platform === 'youtube' ? '!text-youtube' : '!text-instagram'} /> {o.label}
                  </MenuItem>
                ))}
                <MenuSeparator />
                <MenuLabel>Use this text on</MenuLabel>
                {twins.length > 0 && twins.length < p.others.length && <MenuItem onSelect={() => p.onApplyTo(twins.map((t) => t.id))}>Other {youtube ? 'YouTube channel' : 'Instagram account'}</MenuItem>}
                <MenuItem onSelect={() => p.onApplyTo(p.others.map((o) => o.id))}>All other chosen accounts</MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      {accountError && (
        <Notice
          tone="bad"
          action={
            <Button asChild size="xs">
              <Link to="/accounts" target="_blank">Accounts</Link>
            </Button>
          }
        >
          {accountError}
        </Notice>
      )}
      {manual && <Notice tone="info">You get a reminder at the planned time with this text ready to copy, then paste the link back here. Nothing is sent to {youtube ? 'YouTube' : 'Instagram'} automatically.</Notice>}
      {issues
        .filter((i) => i.severity === 'warning')
        .map((i) => (
          <Notice key={i.message} tone="busy">
            {i.message}
          </Notice>
        ))}

      {youtube ? <YoutubeFields {...p} error={error} /> : <InstagramFields {...p} error={error} />}
    </div>
  );
}

type FieldsProps = EditorProps & { error: (f: Issue['field']) => string | undefined };

function YoutubeFields({ draft: d, media, onChange, error, account }: FieldsProps) {
  const short = media !== null && isYoutubeShort(media);
  return (
    <>
      <Field label="Title" error={error('title')} aside={<Counter used={chars(d.title)} max={YOUTUBE_LIMITS.titleChars} />}>
        {(ids) => <Input {...ids} value={d.title} onChange={(e) => onChange({ title: e.target.value })} placeholder="What is this video about?" />}
      </Field>
      <Field label="Description" error={error('caption')} aside={<Counter used={chars(d.caption)} max={YOUTUBE_LIMITS.descriptionChars} />}>
        {(ids) => <Textarea {...ids} className="min-h-32" value={d.caption} onChange={(e) => onChange({ caption: e.target.value })} placeholder="Tell viewers more. Links and #hashtags work here." />}
      </Field>
      <Field label="Tags" error={error('tags')} hint="Press Enter or comma after each tag." aside={<Counter used={youtubeTagLength(d.tags)} max={YOUTUBE_LIMITS.tagChars} />}>
        {(ids) => <TagInput {...ids} value={d.tags} onChange={(tags) => onChange({ tags })} parse={parseTags} placeholder="travel, mumbai, night walk" />}
      </Field>
      <CoverField
        platform="youtube"
        cover={d.cover}
        video={media}
        onChange={(cover) => onChange({ cover })}
        error={error('cover')}
        hint={short ? 'For Shorts, YouTube shows thumbnails only in some places.' : 'JPEG or PNG, 1280 × 720 works best. Without one, YouTube picks a frame. Custom thumbnails need a phone-verified channel.'}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Visibility" hint={d.privacyStatus === 'public' ? 'Uploaded early as Private, then released by YouTube on time.' : 'Uploaded at the planned time and kept this way.'}>
          {(ids) => (
            <Select
              {...ids}
              value={d.privacyStatus}
              onChange={(v) => onChange({ privacyStatus: v as PrivacyStatus })}
              options={[
                { value: 'public', label: 'Public', icon: <Globe className="size-3.5 text-faint" /> },
                { value: 'unlisted', label: 'Unlisted', icon: <Link2 className="size-3.5 text-faint" /> },
                { value: 'private', label: 'Private', icon: <Lock className="size-3.5 text-faint" /> },
              ]}
            />
          )}
        </Field>
        <Field label="Category">{(ids) => <Select {...ids} value={d.categoryId} onChange={(categoryId) => onChange({ categoryId })} options={YOUTUBE_CATEGORIES.map((c) => ({ value: c.id, label: c.name }))} />}</Field>
      </div>
      <div className="divide-y rounded-lg border px-3.5 py-1">
        <SwitchRow label="Made for kids" hint="Required by law. Turns off comments and personalised ads." checked={d.madeForKids} onChange={(madeForKids) => onChange({ madeForKids })} />
        <SwitchRow label="Notify subscribers" hint={`Sends a notification to ${account.label} subscribers.`} checked={d.notifySubscribers} onChange={(notifySubscribers) => onChange({ notifySubscribers })} />
        <SwitchRow label="Altered or synthetic content" hint="Turn on for realistic footage made or changed with AI." checked={d.containsSyntheticMedia} onChange={(containsSyntheticMedia) => onChange({ containsSyntheticMedia })} />
      </div>
    </>
  );
}

function InstagramFields({ draft: d, media, onChange, error }: FieldsProps) {
  const full = composeInstagramCaption(d.caption, d.hashtags);
  const inCaption = (d.caption.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).length;
  const types: InstagramMediaType[] = media?.kind === 'video' ? ['REELS', 'STORIES'] : media ? ['IMAGE', 'STORIES'] : ['REELS', 'IMAGE', 'STORIES'];
  const story = d.mediaType === 'STORIES';
  return (
    <>
      <div>
        <p className="mb-1.5 text-[13px] font-medium">Post type</p>
        <Segmented label="Post type" value={d.mediaType} onChange={(mediaType) => onChange({ mediaType })} options={types.map((t) => ({ value: t, label: INSTAGRAM_MEDIA_TYPE_LABEL[t] }))} />
        {error('media') && <p role="alert" className="mt-1.5 text-xs text-bad">{error('media')}</p>}
      </div>
      {!story && (
        <>
          <Field label="Caption" error={error('caption')} hint="The count includes your hashtags." aside={<Counter used={chars(full)} max={INSTAGRAM_LIMITS.captionChars} />}>
            {(ids) => <Textarea {...ids} className="min-h-32" value={d.caption} onChange={(e) => onChange({ caption: e.target.value })} placeholder="Write a caption" />}
          </Field>
          <Field label="Hashtags" error={error('hashtags')} hint="Added below the caption. Paste a whole list at once if you like." aside={<Counter used={d.hashtags.length + inCaption} max={INSTAGRAM_LIMITS.hashtags} />}>
            {(ids) => <TagInput {...ids} value={d.hashtags} onChange={(hashtags) => onChange({ hashtags })} parse={parseHashtags} prefix="#" splitOnSpace placeholder="mumbai nightwalk streetfood" />}
          </Field>
        </>
      )}
      {d.mediaType === 'REELS' && (
        <>
          <CoverField platform="instagram" cover={d.cover} video={media} onChange={(cover) => onChange({ cover })} error={error('cover')} hint="JPEG, 9:16, up to 8 MB. Without one, Instagram uses the first frame." />
          <div className="rounded-lg border px-3.5 py-1">
            <SwitchRow label="Also show in the main feed" hint="Otherwise it appears only in the Reels tab." checked={d.shareToFeed} onChange={(shareToFeed) => onChange({ shareToFeed })} />
          </div>
        </>
      )}
      {d.mediaType === 'IMAGE' && (
        <Field label="Alt text" hint="Describes the image for people who cannot see it.">
          {(ids) => <Input {...ids} value={d.altText} maxLength={1000} onChange={(e) => onChange({ altText: e.target.value })} />}
        </Field>
      )}
      <p className="text-xs leading-relaxed text-faint">Music from Instagram’s library, location tags, polls and stickers are not available through Instagram’s official API. Use “Remind me” when a post needs them.</p>
    </>
  );
}

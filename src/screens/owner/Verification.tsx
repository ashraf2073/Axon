import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { emailVerificationSubmitted, getVerification, requestVerification } from '../../api/owner';
import { VERIFY_DAYS } from '../../config';
import { friendly } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { pickPhoto, removeVerificationFiles, uploadVerificationPhoto } from '../../lib/images';
import { toast } from '../../lib/toast';
import { useData } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { useSession } from '../../state/session';
import { colors, radius } from '../../theme';
import type { VerificationDocType } from '../../types';
import { Button } from '../../ui/Button';
import { Chip, ChipWrap } from '../../ui/Chips';
import { Checkbox, MenuRow, Notice } from '../../ui/Fields';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { Card, Row, SectionTitle } from '../../ui/Layout';
import { Header, Screen } from '../../ui/Screen';
import { Sheet } from '../../ui/Sheet';
import { ErrorState, Loading } from '../../ui/States';
import { Text } from '../../ui/Text';
import { VerifiedTick } from '../../ui/Verified';

type Props = NativeStackScreenProps<RootParams, 'Verification'>;

export const MIN_PHOTOS = 2;
const MAX_PHOTOS = 5;
const MAX_DOCS = 3;

export const DOC_TYPES: { key: VerificationDocType; label: string }[] = [
  { key: 'business_certificate', label: 'Business registration certificate' },
  { key: 'business_permit', label: 'Business permit or licence' },
  { key: 'national_id', label: 'National ID' },
  { key: 'passport', label: 'Passport' },
  { key: 'other_proof', label: 'Other formal proof' },
];

/** Thumbnails of the photos picked so far, each with a remove button, and a button to add more. */
function PhotoStrip({
  uris,
  max,
  onAdd,
  onRemove,
  addLabel,
}: {
  uris: string[];
  max: number;
  onAdd: () => void;
  onRemove: (i: number) => void;
  addLabel: string;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
      {uris.map((u, i) => (
        <View key={u} style={{ width: 84, height: 84, borderRadius: radius.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.border2 }}>
          <Image source={{ uri: u }} style={{ width: '100%', height: '100%' }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove photo ${i + 1}`}
            onPress={() => onRemove(i)}
            hitSlop={6}
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: 'rgba(0,0,0,0.65)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="x" size={13} color={colors.white} />
          </Pressable>
        </View>
      ))}
      {uris.length < max ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={addLabel}
          onPress={onAdd}
          style={{
            width: 84,
            height: 84,
            borderRadius: radius.md,
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: colors.blueLight,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
          }}
        >
          <Icon name="camera" size={20} color={colors.blueLight} />
          <Text v="tiny" color={colors.blueLight}>
            Add
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function VerificationScreen({ navigation, route }: Props) {
  const { storeId } = route.params;
  const profile = useSession((s) => s.profile);
  const store = useSession((s) => s.stores.find((x) => x.id === storeId) ?? null);
  const upsertStore = useSession((s) => s.upsertStore);
  const q = useData(() => getVerification(storeId), [storeId]);

  const [photos, setPhotos] = useState<string[]>([]);
  const [docs, setDocs] = useState<string[]>([]);
  const [docType, setDocType] = useState<VerificationDocType | null>(null);
  const [note, setNote] = useState('');
  const [agree, setAgree] = useState(false);
  const [target, setTarget] = useState<'photos' | 'docs' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [emailTried, setEmailTried] = useState(false);

  if (!profile || !store) return null;
  const fmt = (iso: string) => formatDate(iso, profile.date_format);
  const v = q.data;

  const choose = async (source: 'library' | 'camera') => {
    const which = target;
    setTarget(null);
    if (!which) return;
    try {
      const uri = await pickPhoto(source);
      if (!uri) return;
      if (which === 'photos') setPhotos((cur) => [...cur, uri].slice(0, MAX_PHOTOS));
      else setDocs((cur) => [...cur, uri].slice(0, MAX_DOCS));
    } catch (e) {
      toast.error(friendly(e));
    }
  };

  const missing: string[] = [];
  if (photos.length < MIN_PHOTOS) missing.push(`${MIN_PHOTOS - photos.length} more photo${MIN_PHOTOS - photos.length === 1 ? '' : 's'} of your business`);
  if (!docType) missing.push('which document you are sending');
  if (docs.length < 1) missing.push('a photo of that document');
  if (!agree) missing.push('your OK that we may look at these');

  const submit = async () => {
    setTouched(true);
    setError(null);
    if (missing.length || !docType) return;
    const uploaded: string[] = [];
    try {
      const total = photos.length + docs.length;
      const sent: { photoPaths: string[]; docPaths: string[] } = { photoPaths: [], docPaths: [] };
      for (const [i, uri] of [...photos, ...docs].entries()) {
        setBusy(`Uploading ${i + 1} of ${total}`);
        const path = await uploadVerificationPhoto(profile.id, store.id, uri);
        uploaded.push(path);
        (i < photos.length ? sent.photoPaths : sent.docPaths).push(path);
      }
      setBusy('Sending to the Axon group');
      const made = await requestVerification({
        storeId: store.id,
        docType,
        note: note.trim(),
        photos: sent.photoPaths,
        docs: sent.docPaths,
      });
      // the request is saved; the confirmation email is a bonus that must never block the screen
      const emailed = await emailVerificationSubmitted(made.id);
      setEmailTried(!emailed);
      setPhotos([]);
      setDocs([]);
      setNote('');
      setAgree(false);
      toast.success('Submitted to the Axon group.');
      q.reload();
    } catch (e) {
      await removeVerificationFiles(uploaded);
      setError(friendly(e));
      q.reload();
    } finally {
      setBusy(null);
    }
  };

  const resend = async () => {
    const id = v?.request?.id;
    if (!id) return;
    setBusy('Sending the email');
    const ok = await emailVerificationSubmitted(id);
    setBusy(null);
    if (ok) {
      setEmailTried(false);
      q.reload();
      toast.success('Email sent.');
    } else {
      toast.error('The email could not be sent right now. Your request is safe; try again later.');
    }
  };

  const req = v?.request ?? null;
  const verified = store.verified || !!v?.verified;
  const waiting = !verified && req?.status === 'pending';
  const form = !!v && !verified && !waiting && v.can_apply;
  const coolingDown = !!v && !verified && !waiting && !v.can_apply;

  return (
    <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
      <Header title="Verified tick" subtitle={store.name} />

      {q.loading && !v ? (
        <Loading label="Checking your status" />
      ) : q.error && !v ? (
        <ErrorState message={q.error} onRetry={q.reload} />
      ) : verified ? (
        <Card accent={colors.blueLight}>
          <Row gap={10}>
            <VerifiedTick size={30} />
            <Text v="h2">You are verified</Text>
          </Row>
          <Text v="body" style={{ marginTop: 10 }}>
            {store.name} now wears the blue tick{v?.verified_at || store.verified_at ? ` since ${fmt((v?.verified_at ?? store.verified_at)!)}` : ''}.
            Customers see it next to your name in search and on your store page. Thank you for keeping AXON honest.
          </Text>
        </Card>
      ) : waiting && req ? (
        <>
          <Card accent={colors.amber}>
            <Row gap={10}>
              <Icon name="clock" size={24} color={colors.amber} />
              <Text v="h2">Submitted to the Axon group</Text>
            </Row>
            <Text v="body" style={{ marginTop: 10 }}>
              Your request is under consideration. We will get back to you within {VERIFY_DAYS} days, by email.
            </Text>
            <Text v="small" style={{ marginTop: 8 }}>
              Sent on {fmt(req.submitted_at)}.
            </Text>
          </Card>
          <Notice tone="info">
            <Text v="body" color={colors.text}>
              No email from us within {VERIFY_DAYS} days means the request was declined. You are welcome to try again
              {v?.next_try_at ? ` from ${fmt(v.next_try_at)}` : ' after that'}. Asking again sooner is not possible.
            </Text>
          </Notice>
          {!req.submitted_email_sent || emailTried ? (
            <Card style={{ marginTop: 4 }}>
              <Text v="small" style={{ marginBottom: 8 }}>
                We could not send your "received" email yet. Your request is safe and in the queue either way.
              </Text>
              <Button title="Send the email again" size="sm" variant="outline" full={false} onPress={() => void resend()} loading={!!busy} />
            </Card>
          ) : null}
        </>
      ) : coolingDown && v ? (
        <>
          <Card accent={colors.red}>
            <Row gap={10}>
              <Icon name="slash" size={22} color={colors.red} />
              <Text v="h2">Not this time</Text>
            </Row>
            <Text v="body" style={{ marginTop: 10 }}>
              {req?.decision_note
                ? `The team said: "${req.decision_note}"`
                : 'The team could not confirm the business from what was sent.'}
            </Text>
          </Card>
          <Notice tone="info">
            <Text v="body" color={colors.text}>
              You can send a fresh request{v.next_try_at ? ` from ${fmt(v.next_try_at)}` : ' later'}. Clearer photos and a readable document help a lot.
            </Text>
          </Notice>
        </>
      ) : null}

      {form ? (
        <>
          {req ? (
            <Notice tone="info">
              <Text v="body" color={colors.text}>
                {req.status === 'expired'
                  ? `Your last request got no answer in ${VERIFY_DAYS} days, which counts as declined. Good news: you can apply again now.`
                  : 'You can apply again now. Clear photos and a readable document make the difference.'}
              </Text>
            </Notice>
          ) : null}

          <Card accent={colors.blueLight} style={{ marginBottom: 6 }}>
            <Row gap={10}>
              <VerifiedTick size={26} />
              <Text v="h2">A tick looks good on you</Text>
            </Row>
            <Text v="body" style={{ marginTop: 10 }}>
              Shoppers trust a shop with a blue tick faster than one with a very good smile (and we are sure yours is lovely).
              The tick tells them you are the real thing, and real businesses get more taps.
            </Text>
            <Text v="body" style={{ marginTop: 8 }}>
              It costs nothing. Not one shilling, not now, not later. If anyone ever asks you to pay for it, that was not us.
            </Text>
          </Card>

          {error ? (
            <Notice tone="bad">
              <Text v="body" color={colors.text}>
                {error}
              </Text>
            </Notice>
          ) : null}

          <SectionTitle title="1. Show us the place" />
          <Text v="body">
            At least {MIN_PHOTOS} clear photos of your shop, supermarket or workplace: the outside with the signboard, and the
            inside with your goods. Required.
          </Text>
          <PhotoStrip
            uris={photos}
            max={MAX_PHOTOS}
            onAdd={() => setTarget('photos')}
            onRemove={(i) => setPhotos((cur) => cur.filter((_, j) => j !== i))}
            addLabel="Add a photo of your business"
          />
          {touched && photos.length < MIN_PHOTOS ? (
            <Text v="small" color={colors.red} style={{ marginTop: 6 }}>
              Please add at least {MIN_PHOTOS} photos of your business.
            </Text>
          ) : null}

          <SectionTitle title="2. Prove it is real" />
          <Text v="body" style={{ marginBottom: 10 }}>
            Send one document. A business registration certificate is best. No certificate? A permit, an ID or any other formal
            proof is welcome. Every kind of business is, from the market stall to the supermarket.
          </Text>
          <ChipWrap>
            {DOC_TYPES.map((d) => (
              <Chip key={d.key} label={d.label} selected={docType === d.key} onPress={() => setDocType(d.key)} />
            ))}
          </ChipWrap>
          <PhotoStrip
            uris={docs}
            max={MAX_DOCS}
            onAdd={() => setTarget('docs')}
            onRemove={(i) => setDocs((cur) => cur.filter((_, j) => j !== i))}
            addLabel="Add a photo of your document"
          />
          <Text v="tiny" style={{ marginTop: 6 }}>
            Take the photo flat, in good light, with all four corners showing and the text readable.
          </Text>
          {touched && (!docType || docs.length < 1) ? (
            <Text v="small" color={colors.red} style={{ marginTop: 6 }}>
              Choose the document and add a photo of it.
            </Text>
          ) : null}

          <View style={{ height: 16 }} />
          <Input
            label="Anything we should know? (optional)"
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={300}
            placeholder="For example: the shop is on the second floor, behind the petrol station."
          />

          <Checkbox checked={agree} onChange={setAgree} error={touched && !agree}>
            <Text v="body">
              I agree that the AXON team may look at these photos and documents to check my business. They are used for this
              check only and are deleted once we have decided.
            </Text>
          </Checkbox>

          {touched && missing.length ? (
            <Text v="small" color={colors.amber} style={{ marginBottom: 10 }}>
              Still needed: {missing.join(', ')}.
            </Text>
          ) : null}
          <Button title={busy ?? 'Send to the Axon group'} icon="send" onPress={() => void submit()} loading={!!busy} />
          <Text v="tiny" center style={{ marginTop: 8 }}>
            We reply within {VERIFY_DAYS} days.
          </Text>
        </>
      ) : null}

      <Sheet visible={target !== null} onClose={() => setTarget(null)} title={target === 'docs' ? 'Photo of your document' : 'Photo of your business'}>
        <MenuRow icon="camera" label="Take a photo" onPress={() => void choose('camera')} color={colors.pink} />
        <MenuRow icon="image" label="Choose from gallery" onPress={() => void choose('library')} />
        <View style={{ height: 8 }} />
      </Sheet>

      <View style={{ height: 8 }} />
      <Button title="Back" variant="ghost" size="sm" onPress={() => navigation.goBack()} />
    </Screen>
  );
}

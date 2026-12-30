import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Share, View } from 'react-native';
import { createStore, deleteStore, updateStore, type StoreInput } from '../../api/owner';
import { STORE_KINDS } from '../../lib/content';
import { DELIVERY_MODES } from '../../lib/delivery';
import { friendly } from '../../lib/errors';
import { CURRENCIES } from '../../lib/format';
import { deleteImageByUrl, pickImage, uploadImage } from '../../lib/images';
import { locationAccess, openLocationSettings, requestLocation, type LocationAccess } from '../../lib/location';
import { toast } from '../../lib/toast';
import type { RootParams } from '../../nav/types';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import type { Currency, DeliveryMode, DeliveryPay, StoreKind } from '../../types';
import { Button } from '../../ui/Button';
import { Chip, ChipWrap } from '../../ui/Chips';
import { MenuRow, Notice } from '../../ui/Fields';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { Card } from '../../ui/Layout';
import { ShopAvatar } from '../../ui/ShopAvatar';
import { Header, Screen } from '../../ui/Screen';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'StoreForm' | 'StoreSetup'>;

const PAY_TIMES: { key: DeliveryPay; label: string; hint: string }[] = [
  { key: 'before', label: 'Before it leaves', hint: 'Customers pay first. AXON will not let an unpaid order be sent out.' },
  { key: 'on_delivery', label: 'On delivery', hint: 'Customers pay when the goods arrive, in cash or by phone.' },
  { key: 'either', label: 'Customer chooses', hint: 'They may pay first or on delivery.' },
];

/** Used twice: as the first-run business setup, and to add or edit a business later. */
export function StoreFormScreen({ navigation, route }: Props) {
  const gate = route.name === 'StoreSetup';
  const editId = route.name === 'StoreForm' ? route.params?.id : undefined;

  const profile = useSession((s) => s.profile);
  const stores = useSession((s) => s.stores);
  const upsertStore = useSession((s) => s.upsertStore);
  const setActiveStore = useSession((s) => s.setActiveStore);
  const removeStore = useSession((s) => s.removeStore);
  const signOut = useSession((s) => s.signOut);
  const existing = editId ? (stores.find((s) => s.id === editId) ?? null) : null;

  const [name, setName] = useState(existing?.name ?? '');
  const [kind, setKind] = useState<StoreKind>(existing?.kind ?? 'shop');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [location, setLocation] = useState(existing?.location ?? '');
  const [phone, setPhone] = useState(existing?.phone ?? profile?.phone ?? '');
  const [currency, setCurrency] = useState<Currency>(existing?.currency ?? 'KES');
  const [payment, setPayment] = useState(existing?.payment_info ?? '');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(existing?.delivery_mode ?? 'none');
  const [deliveryFee, setDeliveryFee] = useState(existing && existing.delivery_fee > 0 ? String(existing.delivery_fee) : '');
  const [freeOver, setFreeOver] = useState(existing && existing.delivery_free_over > 0 ? String(existing.delivery_free_over) : '');
  const [deliveryNote, setDeliveryNote] = useState(existing?.delivery_note ?? '');
  const [deliveryPay, setDeliveryPay] = useState<DeliveryPay>(existing?.delivery_pay ?? 'either');
  const [returnDays, setReturnDays] = useState(existing && existing.return_days > 0 ? String(existing.return_days) : '');
  const [returnNote, setReturnNote] = useState(existing?.return_note ?? '');
  const [logoUri, setLogoUri] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [picker, setPicker] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // where the business is, found by the phone (the owner does not type coordinates)
  const [pos, setPos] = useState<{ lat: number; lng: number; accuracy: number | null } | null>(
    existing && existing.lat != null && existing.lng != null ? { lat: existing.lat, lng: existing.lng, accuracy: null } : null,
  );
  const [pinnedNow, setPinnedNow] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [locAccess, setLocAccess] = useState<LocationAccess>('ask');
  const asked = useRef(false);

  const detect = useCallback(async () => {
    setLocating(true);
    setLocError(null);
    try {
      const fix = await requestLocation();
      setPos({ lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy });
      setPinnedNow(true);
      setLocation((cur) => (cur.trim() ? cur : fix.label.slice(0, 80)));
    } catch (e) {
      setLocError(friendly(e));
      setLocAccess(await locationAccess());
    } finally {
      setLocating(false);
    }
  }, []);

  // A new business finds its own place as soon as the form opens: the phone asks once for permission.
  useEffect(() => {
    if (existing || asked.current) return;
    asked.current = true;
    void detect();
  }, [existing, detect]);

  const [delOpen, setDelOpen] = useState(false);
  const [delText, setDelText] = useState('');
  const [delBusy, setDelBusy] = useState(false);

  if (!profile) return null;
  if (editId && !existing) {
    return (
      <Screen>
        <Header title="Edit business" />
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            This business no longer exists.
          </Text>
        </Notice>
        <Button title="Go back" onPress={() => navigation.goBack()} />
      </Screen>
    );
  }

  const phoneDigits = phone.replace(/\D/g, '').length;
  const feeNum = deliveryFee.trim() === '' ? 0 : Number(deliveryFee.replace(/,/g, ''));
  const freeOverNum = freeOver.trim() === '' ? 0 : Number(freeOver.replace(/,/g, ''));
  const daysNum = returnDays.trim() === '' ? 0 : Number(returnDays);
  const errs = {
    returnDays: Number.isInteger(daysNum) && daysNum >= 0 && daysNum <= 90 ? null : 'Enter a whole number from 0 to 90.',
    name: name.trim().length < 2 || name.trim().length > 80 ? 'Enter a business name (2 to 80 characters).' : null,
    phone: phone.trim() && phoneDigits < 7 ? 'Enter a valid phone number, or leave it empty.' : null,
    fee:
      deliveryMode === 'paid' && !(feeNum > 0)
        ? 'Enter the delivery fee the customer pays.'
        : Number.isNaN(feeNum) || feeNum < 0
          ? 'Enter a valid amount.'
          : null,
    freeOver: Number.isNaN(freeOverNum) || freeOverNum < 0 ? 'Enter a valid amount, or leave it empty.' : null,
  };
  const bad = Object.values(errs).some(Boolean);
  const shownLogo = logoUri ?? (removeLogo ? null : (existing?.logo_url ?? null));

  const choose = async (source: 'library' | 'camera') => {
    setPicker(false);
    try {
      const uri = await pickImage(source);
      if (uri) {
        setLogoUri(uri);
        setRemoveLogo(false);
      }
    } catch (e) {
      toast.error(friendly(e));
    }
  };

  const submit = async () => {
    setTouched(true);
    setError(null);
    if (bad) return;
    setBusy(true);
    const input: StoreInput = {
      name: name.trim(),
      kind,
      description: description.trim(),
      location: location.trim(),
      phone: phone.trim(),
      currency,
      payment_info: payment.trim(),
      delivery_mode: deliveryMode,
      delivery_fee: deliveryMode === 'paid' ? feeNum : 0,
      delivery_free_over: deliveryMode === 'paid' ? freeOverNum : 0,
      delivery_note: deliveryMode === 'none' ? '' : deliveryNote.trim(),
      delivery_pay: deliveryPay,
      return_days: daysNum,
      return_note: daysNum > 0 ? returnNote.trim() : '',
    };
    if (pos && (pinnedNow || !existing)) {
      input.lat = pos.lat;
      input.lng = pos.lng;
      input.located_at = new Date().toISOString();
    }
    let uploaded: string | null = null;
    try {
      if (existing) {
        if (logoUri) {
          uploaded = await uploadImage(existing.id, logoUri);
          input.logo_url = uploaded;
        } else if (removeLogo) {
          input.logo_url = null;
        }
        const saved = await updateStore(existing.id, input);
        if (existing.logo_url && (logoUri || removeLogo)) await deleteImageByUrl(existing.logo_url);
        upsertStore(saved);
        toast.success('Business updated.');
        navigation.goBack();
      } else {
        let saved = await createStore(profile.id, input);
        if (logoUri) {
          try {
            uploaded = await uploadImage(saved.id, logoUri);
            saved = await updateStore(saved.id, { logo_url: uploaded });
          } catch (e) {
            toast.error(`Business created, but the profile picture could not be saved. ${friendly(e)}`);
          }
        }
        upsertStore(saved);
        setActiveStore(saved.id);
        toast.success(`${saved.name} is ready.`);
        if (!gate) navigation.goBack();
      }
    } catch (e) {
      if (uploaded && existing) await deleteImageByUrl(uploaded);
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!existing) return;
    if (delText.trim().toLowerCase() !== existing.name.trim().toLowerCase()) {
      return setError('Type the business name exactly to confirm.');
    }
    setDelBusy(true);
    try {
      await deleteStore(existing);
      removeStore(existing.id);
      setDelOpen(false);
      toast.success('Business deleted.');
      if (navigation.canGoBack()) navigation.goBack();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setDelBusy(false);
    }
  };

  return (
    <Screen>
      <Header
        title={existing ? 'Edit business' : gate ? 'Set up your business' : 'Add a business'}
        subtitle={gate ? 'Last step before you start' : undefined}
        back={!gate}
        right={
          gate ? (
            <Pressable onPress={() => void signOut()} hitSlop={8} accessibilityRole="button">
              <Text v="small" color={colors.blueLight}>
                Sign out
              </Text>
            </Pressable>
          ) : undefined
        }
      />
      {gate ? (
        <Notice tone="info">
          <Text v="body" color={colors.text}>
            Tell AXON about your shop, farm, company or supermarket. You can add more businesses and change all of this later.
          </Text>
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="bad">
          <Text v="body" color={colors.text}>
            {error}
          </Text>
        </Notice>
      ) : null}

      <Pressable
        onPress={() => setPicker(true)}
        accessibilityRole="button"
        accessibilityLabel="Add or change the shop profile picture"
        style={{ alignSelf: 'center', width: 112, height: 112, marginBottom: 8 }}
      >
        <ShopAvatar uri={shownLogo} name={name.trim() || 'Your shop'} size={112} />
        <View
          style={{
            position: 'absolute',
            right: 2,
            bottom: 2,
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: colors.pink,
            borderWidth: 2,
            borderColor: colors.bg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="camera" size={15} color={colors.white} />
        </View>
      </Pressable>
      <Text v="label" center>
        Shop profile picture (optional)
      </Text>
      <Text v="small" center style={{ marginBottom: 16 }}>
        You can skip this. A clear photo of your shop front or your logo helps customers spot you in search.
      </Text>

      <Input
        label="Business name"
        icon="briefcase"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Mama Njeri Farm"
        maxLength={80}
        error={touched ? errs.name : null}
      />

      <Text v="label" style={{ marginBottom: 8 }}>
        Type of business
      </Text>
      <ChipWrap>
        {STORE_KINDS.map((k) => (
          <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
        ))}
      </ChipWrap>
      <View style={{ height: 14 }} />

      <Input
        label="About the business (optional)"
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={400}
        placeholder="What you sell and what makes you special"
      />
      <Input label="Location (optional)" icon="map-pin" value={location} onChangeText={setLocation} maxLength={80} placeholder="Town or area" />
      <Card style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="map-pin" size={16} color={pos ? colors.green : colors.amber} />
          <Text v="label" color={pos ? colors.green : colors.amber}>
            {locating ? 'Finding where you are...' : pos ? 'Business pinned on the map' : 'Not pinned on the map yet'}
          </Text>
        </View>
        <Text v="small" style={{ marginTop: 6, marginBottom: 10 }}>
          {pos
            ? 'Customers near you will find this business, nearest first.'
            : 'Allow location and AXON pins this business for you, so nearby customers can find it. Do it while you are at the business.'}
        </Text>
        {locError ? (
          <Text v="small" color={colors.amber} style={{ marginBottom: 10 }}>
            {locError}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button
            title={pos ? 'Pin my current spot again' : 'Use my current location'}
            icon="crosshair"
            size="sm"
            variant="outline"
            full={false}
            onPress={() => void detect()}
            loading={locating}
          />
          {locError && locAccess === 'blocked' ? (
            <Button title="Open phone settings" size="sm" variant="ghost" full={false} onPress={openLocationSettings} />
          ) : null}
        </View>
      </Card>
      <Input
        label="Business phone (optional)"
        icon="phone"
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        error={touched ? errs.phone : null}
        hint="Customers can tap it to call you."
      />

      <Text v="label" style={{ marginBottom: 8 }}>
        Currency
      </Text>
      <ChipWrap>
        {CURRENCIES.map((c) => (
          <Chip key={c.code} label={`${c.code} (${c.symbol})`} selected={currency === c.code} onPress={() => setCurrency(c.code)} />
        ))}
      </ChipWrap>
      <View style={{ height: 14 }} />

      <Input
        label="How customers should pay (optional)"
        value={payment}
        onChangeText={setPayment}
        multiline
        maxLength={400}
        placeholder="e.g. M-Pesa Till 123456. Cash on pickup."
        hint="Shown to customers at checkout. AXON does not handle the money."
      />

      <Text v="label" style={{ marginBottom: 4 }}>
        Delivery
      </Text>
      <Text v="small" style={{ marginBottom: 8 }}>
        Customers who shop online see this before they order. Customers standing in your shop always collect.
      </Text>
      <ChipWrap>
        {DELIVERY_MODES.map((m) => (
          <Chip key={m.key} label={m.label} selected={deliveryMode === m.key} onPress={() => setDeliveryMode(m.key)} />
        ))}
      </ChipWrap>
      <Text v="small" style={{ marginTop: 8, marginBottom: 12 }}>
        {DELIVERY_MODES.find((m) => m.key === deliveryMode)?.hint}
      </Text>
      {deliveryMode === 'paid' ? (
        <>
          <Input
            label={`Delivery fee (${currency})`}
            icon="truck"
            value={deliveryFee}
            onChangeText={setDeliveryFee}
            keyboardType="decimal-pad"
            error={touched ? errs.fee : null}
          />
          <Input
            label={`Free delivery for orders of (${currency}), optional`}
            value={freeOver}
            onChangeText={setFreeOver}
            keyboardType="decimal-pad"
            error={touched ? errs.freeOver : null}
            hint="Leave empty to always charge the fee."
          />
        </>
      ) : null}
      {deliveryMode !== 'none' ? (
        <>
          <Text v="bodyMed" style={{ marginTop: 6, marginBottom: 8 }}>
            When is a delivery paid?
          </Text>
          <ChipWrap>
            {PAY_TIMES.map((t) => (
              <Chip key={t.key} label={t.label} selected={deliveryPay === t.key} onPress={() => setDeliveryPay(t.key)} />
            ))}
          </ChipWrap>
          <Text v="small" style={{ marginBottom: 10 }}>
            {PAY_TIMES.find((t) => t.key === deliveryPay)?.hint}
          </Text>
        </>
      ) : null}

      {deliveryMode !== 'none' ? (
        <Input
          label="Delivery note (optional)"
          value={deliveryNote}
          onChangeText={setDeliveryNote}
          multiline
          maxLength={300}
          placeholder="e.g. We deliver within Nairobi. Same day if you order before 2pm."
        />
      ) : null}

      <Text v="h3" style={{ marginTop: 12 }}>
        Returns
      </Text>
      <Text v="small" style={{ marginBottom: 8 }}>
        How many days after receiving an online order may a customer ask to return it? Leave empty for no returns. Each order keeps the
        rule that applied on the day it was bought.
      </Text>
      <Input label="Return days" value={returnDays} onChangeText={setReturnDays} keyboardType="number-pad" error={touched ? errs.returnDays : null} />
      {daysNum > 0 ? (
        <Input
          label="Return conditions (optional)"
          value={returnNote}
          onChangeText={setReturnNote}
          multiline
          maxLength={300}
          placeholder="e.g. Unopened items only. Fresh food cannot be returned."
        />
      ) : null}

      <Button title={existing ? 'Save changes' : 'Create business'} icon="check" onPress={submit} loading={busy} />

      {existing ? (
        <>
          <Card style={{ marginTop: 18 }}>
            <Text v="label">Store code</Text>
            <Text v="num" color={colors.pinkLight}>
              {existing.code}
            </Text>
            <Text v="small" style={{ marginTop: 4, marginBottom: 10 }}>
              Customers can find this business by its name or this code.
            </Text>
            <Button
              title="Share store code"
              icon="share-2"
              size="sm"
              variant="outline"
              full={false}
              onPress={() =>
                void Share.share({
                  message: `Shop at ${existing.name} on AXON. Open the AXON app and search for the code ${existing.code}.`,
                }).catch(() => undefined)
              }
            />
          </Card>
          <Button
            title="Delete this business"
            variant="danger"
            icon="trash-2"
            onPress={() => {
              setDelText('');
              setError(null);
              setDelOpen(true);
            }}
            style={{ marginTop: 14 }}
          />
        </>
      ) : null}

      <Sheet visible={picker} onClose={() => setPicker(false)} title="Shop profile picture">
        <MenuRow icon="camera" label="Take a photo" onPress={() => void choose('camera')} color={colors.pink} />
        <MenuRow icon="image" label="Choose from gallery" onPress={() => void choose('library')} />
        {shownLogo ? (
          <MenuRow
            icon="trash-2"
            label="Remove picture"
            danger
            onPress={() => {
              setLogoUri(null);
              setRemoveLogo(true);
              setPicker(false);
            }}
          />
        ) : null}
        <View style={{ height: 8 }} />
      </Sheet>

      <Sheet visible={delOpen} onClose={() => !delBusy && setDelOpen(false)} title="Delete business">
        <Notice tone="bad">
          <Text v="body" color={colors.text}>
            This permanently deletes {existing?.name}, with all its items, pictures, sales, expenses and customer orders. This can not be undone.
          </Text>
        </Notice>
        {error ? (
          <Notice tone="warn">
            <Text v="body" color={colors.text}>
              {error}
            </Text>
          </Notice>
        ) : null}
        <Input label="Type the business name to confirm" value={delText} onChangeText={setDelText} autoCorrect={false} />
        <Button title="Delete everything" variant="danger" icon="trash-2" onPress={confirmDelete} loading={delBusy} />
        <View style={{ height: 8 }} />
      </Sheet>
    </Screen>
  );
}

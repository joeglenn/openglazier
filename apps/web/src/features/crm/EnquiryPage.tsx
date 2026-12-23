import { ENQUIRY_MAX_PHOTOS } from '@openglazier/contracts';
import {
  Alert,
  Button,
  Container,
  FileInput,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { crmApi, enquiryConfigQuery } from './api.js';

const TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

/** The public enquiry form: a lead with up to five photos; Turnstile only when a key is set. */
export function EnquiryPage() {
  const { data: config } = useQuery(enquiryConfigQuery);
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const send = useMutation({ meta: { inlineErrors: true }, mutationFn: crmApi.enquire });
  const siteKey = config?.turnstileSiteKey ?? null;
  const fieldErrors = send.error instanceof ApiError ? send.error.fieldErrors : {};

  useEffect(() => {
    if (siteKey === null) return;
    const s = Object.assign(document.createElement('script'), { src: TURNSTILE, async: true });
    document.head.append(s);
    return () => {
      s.remove();
    };
  }, [siteKey]);

  if (send.isSuccess) {
    return (
      <Container size="sm" py="xl">
        <Title order={1}>Thank you</Title>
        <Text mt="sm">We have your enquiry and will be in touch soon.</Text>
      </Container>
    );
  }
  return (
    <Container size="sm" py="xl">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const body = new FormData(e.currentTarget);
          for (const p of photos) body.append('photo', p);
          send.mutate(body);
        }}
      >
        <Stack gap="sm">
          <Title order={1}>Ask for a quote</Title>
          <Select
            label="What do you need?"
            name="jobType"
            allowDeselect={false}
            data={config?.jobTypes ?? []}
            defaultValue={config?.jobTypes[0] ?? null}
            key={config?.jobTypes[0]}
            error={fieldErrors['jobType']}
          />
          <TextInput label="Rough size" name="roughSize" placeholder="e.g. 60 × 72 in" />
          <Textarea
            label="Message"
            name="message"
            autosize
            minRows={3}
            error={fieldErrors['message']}
          />
          <TextInput label="Address" name="address" />
          <TextInput label="Your name" name="name" required error={fieldErrors['name']} />
          <TextInput label="Email" name="email" type="email" error={fieldErrors['email']} />
          <TextInput
            label="Phone"
            name="phone"
            type="tel"
            description="With the country code, e.g. +14035550100"
            error={fieldErrors['phone']}
          />
          <FileInput
            label="Photos"
            description={`Up to ${ENQUIRY_MAX_PHOTOS}, PNG, JPEG or WebP`}
            multiple
            clearable
            accept="image/png,image/jpeg,image/webp"
            value={photos}
            error={photoError ?? fieldErrors['photo']}
            onChange={(files) => {
              const ok = files.length <= ENQUIRY_MAX_PHOTOS;
              setPhotoError(ok ? null : `At most ${ENQUIRY_MAX_PHOTOS} photos`);
              if (ok) setPhotos(files);
            }}
          />
          {/* A honeypot: people never see or fill it. */}
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden
            style={{ position: 'absolute', left: '-10000px' }}
          />
          {siteKey !== null && <div className="cf-turnstile" data-sitekey={siteKey} />}
          {send.error && Object.keys(fieldErrors).length === 0 && (
            <Alert color="red" title="That did not send">
              {errorMessage(send.error)}
            </Alert>
          )}
          <Button type="submit" loading={send.isPending}>
            Send enquiry
          </Button>
        </Stack>
      </form>
    </Container>
  );
}

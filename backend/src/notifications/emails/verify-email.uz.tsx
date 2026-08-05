import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Text,
} from '@react-email/components';
import type { ReactElement } from 'react';

import type { VerifyEmailProps } from './verify-email.en';

export const verifyEmailSubjectUz = 'KnowHub email manzilingizni tasdiqlang';

export default function VerifyEmailUz({ verifyUrl }: VerifyEmailProps): ReactElement {
  return (
    <Html lang="uz">
      <Head />
      <Preview>KnowHubdan foydalanish uchun emailingizni tasdiqlang</Preview>
      <Body style={body}>
        <Container style={container}>
          <Heading style={heading}>Email manzilingizni tasdiqlang</Heading>
          <Text style={text}>
            Ro&apos;yxatdan o&apos;tganingiz uchun rahmat. Email manzilingizni tasdiqlash uchun
            quyidagi tugmani bosing.
          </Text>
          <Button href={verifyUrl} style={button}>
            Emailni tasdiqlash
          </Button>
          <Text style={footer}>
            Agar hisob yaratmagan bo&apos;lsangiz, bu xabarni e&apos;tiborsiz qoldiring.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

const body = { backgroundColor: '#f6f9fc', fontFamily: 'sans-serif' };
const container = { margin: '0 auto', padding: '24px', maxWidth: '480px' };
const heading = { fontSize: '20px', fontWeight: '600', color: '#1a1a1a' };
const text = { fontSize: '14px', lineHeight: '22px', color: '#444' };
const button = {
  backgroundColor: '#2563eb',
  borderRadius: '6px',
  color: '#fff',
  fontSize: '14px',
  fontWeight: '600',
  padding: '12px 20px',
  textDecoration: 'none',
};
const footer = { fontSize: '12px', color: '#888', marginTop: '24px' };

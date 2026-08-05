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

export type VerifyEmailProps = {
  verifyUrl: string;
};

export const verifyEmailSubjectEn = 'Verify your KnowHub email';

export default function VerifyEmailEn({ verifyUrl }: VerifyEmailProps): ReactElement {
  return (
    <Html lang="en">
      <Head />
      <Preview>Confirm your email to use KnowHub</Preview>
      <Body style={body}>
        <Container style={container}>
          <Heading style={heading}>Verify your email</Heading>
          <Text style={text}>
            Thanks for signing up. Click the button below to confirm your email address.
          </Text>
          <Button href={verifyUrl} style={button}>
            Verify email
          </Button>
          <Text style={footer}>If you did not create an account, you can ignore this message.</Text>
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

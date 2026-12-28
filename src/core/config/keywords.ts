/** Options from ssh_config(5), used for suggestions and to spot typing mistakes. */
export const KNOWN_KEYWORDS: readonly string[] =
  `AddKeysToAgent AddressFamily BatchMode BindAddress BindInterface CanonicalDomains
  CanonicalizeFallbackLocal CanonicalizeHostname CanonicalizeMaxDots CanonicalizePermittedCNAMEs
  CASignatureAlgorithms CertificateFile ChannelTimeout CheckHostIP Ciphers ClearAllForwardings
  Compression ConnectionAttempts ConnectTimeout ControlMaster ControlPath ControlPersist
  DynamicForward EnableEscapeCommandline EnableSSHKeysign EscapeChar ExitOnForwardFailure
  FingerprintHash ForkAfterAuthentication ForwardAgent ForwardX11 ForwardX11Timeout
  ForwardX11Trusted GatewayPorts GlobalKnownHostsFile GSSAPIAuthentication
  GSSAPIDelegateCredentials HashKnownHosts Host HostbasedAcceptedAlgorithms
  HostbasedAuthentication HostKeyAlgorithms HostKeyAlias HostName IdentitiesOnly IdentityAgent
  IdentityFile IgnoreUnknown Include IPQoS KbdInteractiveAuthentication KbdInteractiveDevices
  KexAlgorithms KnownHostsCommand LocalCommand LocalForward LogLevel LogVerbose MACs Match
  NoHostAuthenticationForLocalhost NumberOfPasswordPrompts ObscureKeystrokeTiming
  PasswordAuthentication PermitLocalCommand PermitRemoteOpen PKCS11Provider Port
  PreferredAuthentications ProxyCommand ProxyJump ProxyUseFdpass PubkeyAcceptedAlgorithms
  PubkeyAuthentication RefuseConnection RekeyLimit RemoteCommand RemoteForward RequestTTY
  RequiredRSASize RevokedHostKeys SecurityKeyProvider SendEnv ServerAliveCountMax
  ServerAliveInterval SessionType SetEnv StdinNull StreamLocalBindMask StreamLocalBindUnlink
  StrictHostKeyChecking SyslogFacility TCPKeepAlive Tag Tunnel TunnelDevice UpdateHostKeys User
  UserKnownHostsFile VerifyHostKeyDNS VersionAddendum VisualHostKey WarnWeakCrypto
  XAuthLocation`.split(/\s+/);

/** Older names and platform extras that ssh still accepts. Valid, but not worth suggesting. */
const ACCEPTED_KEYWORDS = `ChallengeResponseAuthentication DSAAuthentication HostbasedKeyTypes
  Keepalive PubkeyAcceptedKeyTypes SkeyAuthentication SmartcardDevice TisAuthentication
  UseKeychain`.split(/\s+/);

const known = new Set([...KNOWN_KEYWORDS, ...ACCEPTED_KEYWORDS].map((name) => name.toLowerCase()));

export function isKnownKeyword(keyword: string): boolean {
  return known.has(keyword.toLowerCase());
}

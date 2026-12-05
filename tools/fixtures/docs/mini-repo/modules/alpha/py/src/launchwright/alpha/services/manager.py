"""The managers of the alpha drivers."""

from launchwright.kernel import Manager

from launchwright.alpha.drivers.zeta_voice.contract import ZetaVoiceDriver


class VoiceManager(Manager[ZetaVoiceDriver]):
    """Builds the configured voice drivers."""

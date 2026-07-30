// GERADO a partir do fonte do whatsapp-web.js v1.34.7 — não editar à mão.
// Regenerar: npm run gen:bindings
//
// Esta é a ÚNICA fronteira com os internos do WhatsApp Web. Todo acesso a
// `window.require('WAWeb*')` no projeto passa por aqui.
//
// O motivo de existir: o WhatsApp renomeia e remove estes módulos sem aviso —
// foram 23 quebras desse tipo no upstream nos últimos 12 meses. Com o registry,
// uma renomeação vira erro no boot nomeando o módulo, em vez de
// `undefined is not a function` três horas depois, num método específico.

/** Contrato de um módulo interno do WhatsApp Web. */
export interface WAModuleSpec {
    /** Identificador do módulo no bundle. */
    readonly id: string;
    /**
     * Membros de primeiro nível que o projeto consome, extraídos estaticamente
     * do fonte. Ausência é reportada; só derruba o boot se `critical`.
     */
    readonly expect: readonly string[];
    /**
     * Módulos sem os quais o cliente não funciona. Ausência de membro aqui é
     * erro fatal, não aviso.
     */
    readonly critical?: true;
}

export const WA_MODULES = {
    altDeviceLinkingApi: {
        id: 'WAWebAltDeviceLinkingApi',
        expect: [
            'initializeAltDeviceLinking',
            'initializeQRLinking',
            'setPairingType',
            'startAltLinkingFlow',
        ],
    },
    apiContact: { id: 'WAWebApiContact', expect: ['getAlternateUserWid', 'getCurrentLid', 'getPhoneNumber'] },
    apiDeviceList: { id: 'WAWebApiDeviceList', expect: ['getDeviceIds'] },
    apiMembershipApprovalRequestStore: { id: 'WAWebApiMembershipApprovalRequestStore', expect: ['getMembershipApprovalRequests'] },
    apiMessageInfoStore: { id: 'WAWebApiMessageInfoStore', expect: ['queryMsgInfo'] },
    base64: { id: 'WABase64', expect: ['encodeB64'] },
    bizGatingUtils: { id: 'WAWebBizGatingUtils', expect: ['smbNotesV1Enabled'] },
    bizOrderBridge: { id: 'WAWebBizOrderBridge', expect: ['queryOrder'] },
    bizProductCatalogBridge: { id: 'WAWebBizProductCatalogBridge', expect: ['queryProduct'] },
    blockContactAction: { id: 'WAWebBlockContactAction', expect: ['blockContact', 'unblockContact'] },
    botMessageSecret: { id: 'WAWebBotMessageSecret', expect: ['genBotMsgSecretFromMsgSecret'] },
    botProfileCollection: { id: 'WAWebBotProfileCollection', expect: ['BotProfileCollection'] },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    callCollection: { id: 'WAWebCallCollection', expect: [] },
    changeNewsletterOwnerAction: { id: 'WAWebChangeNewsletterOwnerAction', expect: ['changeNewsletterOwnerAction'] },
    chatClearBridge: { id: 'WAWebChatClearBridge', expect: ['sendClear'] },
    chatForwardMessage: { id: 'WAWebChatForwardMessage', expect: ['forwardMessages'] },
    chatGetters: { id: 'WAWebChatGetters', expect: ['getIsBroadcast', 'getIsNewsletter'] },
    chatLoadMessages: { id: 'WAWebChatLoadMessages', expect: ['loadEarlierMsgs'] },
    chatMessageSearch: { id: 'WAWebChatMessageSearch', expect: ['getSearchContext'] },
    chatSendMessages: { id: 'WAWebChatSendMessages', expect: ['sendGroupInviteMessage'], critical: true },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    chatStateBridge: { id: 'WAWebChatStateBridge', expect: [] },
    cmd: { id: 'WAWebCmd', expect: ['Cmd'], critical: true },
    collections: {
        id: 'WAWebCollections',
        expect: [
            'Blocklist',
            'BusinessProfile',
            'Chat',
            'Contact',
            'Features',
            'GroupMetadata',
            'Label',
            'Msg',
            'NewsletterMetadataCollection',
            'ProfilePicThumb',
            'Reactions',
            'Status',
            'WAWebGroupMetadataCollection',
            'WAWebNewsletterCollection',
            'WAWebNewsletterMetadataCollection',
        ],
        critical: true,
    },
    connModel: { id: 'WAWebConnModel', expect: ['Conn', 'battery', 'plugged'], critical: true },
    contactCollection: { id: 'WAWebContactCollection', expect: ['getMeContact'] },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    contactGetters: { id: 'WAWebContactGetters', expect: [] },
    contactProfilePicThumbBridge: { id: 'WAWebContactProfilePicThumbBridge', expect: ['requestDeletePicture', 'requestProfilePicFromServer', 'sendSetPicture'] },
    contactStatusBridge: { id: 'WAWebContactStatusBridge', expect: ['getStatus', 'setMyStatus'] },
    deleteChatAction: { id: 'WAWebDeleteChatAction', expect: ['sendDelete'] },
    deleteContactAction: { id: 'WAWebDeleteContactAction', expect: ['deleteContactAction'] },
    demoteNewsletterAdminAction: { id: 'WAWebDemoteNewsletterAdminAction', expect: ['demoteNewsletterAdmin'] },
    deprecatedSendIq: { id: 'WADeprecatedSendIq', expect: ['deprecatedCastStanza'] },
    drawerManager: { id: 'WAWebDrawerManager', expect: ['DrawerManager'] },
    editNewsletterMetadataAction: { id: 'WAWebEditNewsletterMetadataAction', expect: ['editNewsletterMetadataAction'] },
    exitGroupAction: { id: 'WAWebExitGroupAction', expect: ['sendExitGroup'] },
    findChatAction: { id: 'WAWebFindChatAction', expect: ['findOrCreateLatestChat'] },
    findCommonGroupsContactAction: { id: 'WAWebFindCommonGroupsContactAction', expect: ['findCommonGroups'] },
    frontendVcardUtils: { id: 'WAWebFrontendVcardUtils', expect: ['vcardFromContactModel'] },
    generateEventCallLink: { id: 'WAWebGenerateEventCallLink', expect: ['createEventCallLink'] },
    getEphemeralFieldsMsgActionsUtils: { id: 'WAWebGetEphemeralFieldsMsgActionsUtils', expect: ['getEphemeralFields'] },
    groupCreateJob: { id: 'WAWebGroupCreateJob', expect: ['createGroup'] },
    groupInviteJob: { id: 'WAWebGroupInviteJob', expect: ['joinGroupViaInvite'] },
    groupInviteV4Job: { id: 'WAWebGroupInviteV4Job', expect: ['joinGroupViaInviteV4'] },
    groupModifyInfoJob: { id: 'WAWebGroupModifyInfoJob', expect: ['setGroupDescription', 'setGroupSubject'] },
    groupQueryJob: { id: 'WAWebGroupQueryJob', expect: ['queryAndUpdateGroupMetadataById', 'queryGroupInvite', 'resetGroupInviteCode'] },
    imageUtils: { id: 'WAWebImageUtils', expect: ['toWebpSticker'] },
    jids: { id: 'WAJids', expect: ['toNewsletterJid'] },
    jidToWid: { id: 'WAWebJidToWid', expect: ['newsletterJidToWid', 'userJidToUserWid'] },
    l10N: { id: 'WAWebL10N', expect: ['getRegion'] },
    launchSocketUtils: { id: 'WAWebLaunchSocketUtils', expect: ['refreshQR'], critical: true },
    lidMigrationUtils: { id: 'WAWebLidMigrationUtils', expect: ['toPn'] },
    linkify: { id: 'WALinkify', expect: ['findLink', 'findLinks'] },
    linkPreviewChatAction: { id: 'WAWebLinkPreviewChatAction', expect: ['getLinkPreview'] },
    loadNewsletterPreviewChatAction: { id: 'WAWebLoadNewsletterPreviewChatAction', expect: ['loadNewsletterPreviewChat'] },
    mediaCalculateFilehash: { id: 'WAMediaCalculateFilehash', expect: ['getRandomFilehash'] },
    mediaDataUtils: { id: 'WAWebMediaDataUtils', expect: ['shouldUseMediaCache'] },
    mediaInMemoryBlobCache: { id: 'WAWebMediaInMemoryBlobCache', expect: ['InMemoryMediaBlobCache'] },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    mediaOpaqueData: { id: 'WAWebMediaOpaqueData', expect: [] },
    mediaStorage: { id: 'WAWebMediaStorage', expect: ['getOrCreateMediaObject'] },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    mediaUpdateMsg: { id: 'WAWebMediaUpdateMsg', expect: [] },
    mexAcceptNewsletterAdminInviteJob: { id: 'WAWebMexAcceptNewsletterAdminInviteJob', expect: ['acceptNewsletterAdminInvite'] },
    mexFetchGroupInviteCodeJob: { id: 'WAWebMexFetchGroupInviteCodeJob', expect: ['fetchMexGroupInviteCode'] },
    mexFetchNewsletterSubscribersJob: { id: 'WAWebMexFetchNewsletterSubscribersJob', expect: ['mexFetchNewsletterSubscribers'] },
    mexRevokeNewsletterAdminInviteJob: { id: 'WAWebMexRevokeNewsletterAdminInviteJob', expect: ['revokeNewsletterAdminInvite'] },
    miscBrowserUtils: { id: 'WAWebMiscBrowserUtils', expect: ['info'] },
    mmsMediaTypes: { id: 'WAWebMmsMediaTypes', expect: ['castToV4', 'msgToMediaType'] },
    modifyParticipantsGroupAction: { id: 'WAWebModifyParticipantsGroupAction', expect: ['demoteParticipants', 'promoteParticipants', 'removeParticipants'] },
    msgActionCapability: {
        id: 'WAWebMsgActionCapability',
        expect: [
            'canAdminRevokeMsg',
            'canEditCaption',
            'canEditText',
            'canSenderRevokeMsg',
            'canStarMsg',
        ],
    },
    msgDataFromModel: { id: 'WAWebMsgDataFromModel', expect: ['msgDataFromMsgModel'] },
    msgKey: { id: 'WAWebMsgKey', expect: ['fromString', 'newId'], critical: true },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    msgReply: { id: 'WAWebMsgReply', expect: [] },
    newsletterCreateQueryJob: { id: 'WAWebNewsletterCreateQueryJob', expect: ['createNewsletterQuery'] },
    newsletterDeleteAction: { id: 'WAWebNewsletterDeleteAction', expect: ['deleteNewsletterAction'] },
    newsletterDemoteAdminJob: { id: 'WAWebNewsletterDemoteAdminJob', expect: ['demoteNewsletterAdminAction'] },
    newsletterDirectorySearchAction: { id: 'WAWebNewsletterDirectorySearchAction', expect: ['fetchNewsletterDirectories'] },
    newsletterGatingUtils: { id: 'WAWebNewsletterGatingUtils', expect: ['getMaxSubscriberNumber', 'isNewsletterCreationEnabled'] },
    newsletterMetadataQueryJob: { id: 'WAWebNewsletterMetadataQueryJob', expect: ['queryNewsletterMetadataByInviteCode'] },
    newsletterModelUtils: { id: 'WAWebNewsletterModelUtils', expect: ['ADMIN_NOTIFICATIONS', 'getRoleByIdentifier'] },
    newsletterSendMessageJob: { id: 'WAWebNewsletterSendMessageJob', expect: ['sendNewsletterMessageJob'] },
    newsletterSendMsgAction: { id: 'WAWebNewsletterSendMsgAction', expect: ['sendNewsletterAdminInviteMessage'] },
    newsletterSubscribeAction: { id: 'WAWebNewsletterSubscribeAction', expect: ['subscribeToNewsletterAction'] },
    newsletterSubscriberListAction: { id: 'WAWebNewsletterSubscriberListAction', expect: ['getSubscribersInContacts'] },
    newsletterUnsubscribeAction: { id: 'WAWebNewsletterUnsubscribeAction', expect: ['unsubscribeFromNewsletterAction'] },
    newsletterUpdateMsgsRecordsJob: { id: 'WAWebNewsletterUpdateMsgsRecordsJob', expect: ['addNewsletterMsgsRecords', 'updateNewsletterMsgRecord'] },
    newsletterUpdateUserSettingJob: { id: 'WAWebNewsletterUpdateUserSettingJob', expect: ['updateNewsletterUserSetting'] },
    noteAction: { id: 'WAWebNoteAction', expect: ['noteAddAction', 'retrieveOnlyNoteForChatJid'] },
    offlineHandler: { id: 'WAWebOfflineHandler', expect: ['OfflineMessageHandler'], critical: true },
    phoneFindCC: { id: 'WAPhoneFindCC', expect: ['findCC'] },
    phoneUtils: { id: 'WAWebPhoneUtils', expect: ['formattedPhoneNumber'] },
    pinInChatSchema: { id: 'WAWebPinInChatSchema', expect: ['getTable'] },
    pinMsgConstants: { id: 'WAWebPinMsgConstants', expect: ['getPinExpiryDuration'] },
    pollsSendVoteMsgAction: { id: 'WAWebPollsSendVoteMsgAction', expect: ['sendVote'] },
    pollsVotesSchema: { id: 'WAWebPollsVotesSchema', expect: ['getTable'] },
    prepRawMedia: { id: 'WAWebPrepRawMedia', expect: ['prepRawMedia'] },
    presenceChatAction: { id: 'WAWebPresenceChatAction', expect: ['sendPresenceAvailable', 'sendPresenceUnavailable'] },
    queryExistsJob: { id: 'WAWebQueryExistsJob', expect: ['queryWidExists'] },
    quotedMsgModelUtils: { id: 'WAWebQuotedMsgModelUtils', expect: ['getQuotedMsgObj'] },
    revokeStatusAction: { id: 'WAWebRevokeStatusAction', expect: ['sendStatusRevokeMsgAction'] },
    saveContactAction: { id: 'WAWebSaveContactAction', expect: ['saveContactAction'] },
    sendEventEditMsgAction: { id: 'WAWebSendEventEditMsgAction', expect: ['sendEventEditMessage'] },
    sendEventResponseMsgAction: { id: 'WAWebSendEventResponseMsgAction', expect: ['sendEventResponseMsg'] },
    sendMessageEditAction: { id: 'WAWebSendMessageEditAction', expect: ['sendMessageEdit'] },
    sendMsgChatAction: { id: 'WAWebSendMsgChatAction', expect: ['addAndSendMsgToChat'] },
    sendNonMessageDataRequest: { id: 'WAWebSendNonMessageDataRequest', expect: ['sendPeerDataOperationRequest'] },
    sendPinMessageAction: { id: 'WAWebSendPinMessageAction', expect: ['sendPinInChatMsg'] },
    sendReactionMsgAction: { id: 'WAWebSendReactionMsgAction', expect: ['sendReactionToMsg'] },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    sendStatusMsgAction: { id: 'WAWebSendStatusMsgAction', expect: [] },
    setPropertyGroupAction: { id: 'WAWebSetPropertyGroupAction', expect: ['setGroupProperty'] },
    setPushnameConnAction: { id: 'WAWebSetPushnameConnAction', expect: ['setPushname'] },
    signalStoreApi: { id: 'WAWebSignalStoreApi', expect: ['waSignalStore'] },
    smaxGroupsAddParticipantsRPC: { id: 'WASmaxGroupsAddParticipantsRPC', expect: ['sendAddParticipantsRPC'] },
    smaxGroupsMembershipRequestsActionRPC: { id: 'WASmaxGroupsMembershipRequestsActionRPC', expect: ['sendMembershipRequestsActionRPC'] },
    socketModel: { id: 'WAWebSocketModel', expect: ['Socket'], critical: true },
    startMediaUploadQpl: { id: 'WAWebStartMediaUploadQpl', expect: ['startMediaUploadQpl'] },
    statusGatingUtils: { id: 'WAWebStatusGatingUtils', expect: ['canCheckStatusRankingPosterGating'] },
    streamModel: { id: 'WAWebStreamModel', expect: ['Stream'] },
    /** Consumido diretamente, sem acesso a membro nomeado. */
    syncGatingUtils: { id: 'WAWebSyncGatingUtils', expect: [] },
    updateUnreadChatAction: { id: 'WAWebUpdateUnreadChatAction', expect: ['sendSeen'] },
    uploadManager: { id: 'WAWebUploadManager', expect: ['encryptAndUpload'] },
    userPrefsGeneral: {
        id: 'WAWebUserPrefsGeneral',
        expect: [
            'getAutoDownloadAudio',
            'getAutoDownloadDocuments',
            'getAutoDownloadPhotos',
            'getAutoDownloadVideos',
            'setAutoDownloadAudio',
            'setAutoDownloadDocuments',
            'setAutoDownloadPhotos',
            'setAutoDownloadVideos',
        ],
    },
    userPrefsInfoStore: { id: 'WAWebUserPrefsInfoStore', expect: ['waNoiseInfo'] },
    userPrefsMeUser: { id: 'WAWebUserPrefsMeUser', expect: ['getMaybeMeLidUser', 'getMaybeMePnUser'], critical: true },
    userPrefsMultiDevice: { id: 'WAWebUserPrefsMultiDevice', expect: ['getADVSecretKey'] },
    userPrefsNotifications: { id: 'WAWebUserPrefsNotifications', expect: ['getGlobalOfflineNotifications', 'setGlobalOfflineNotifications'] },
    vcardGetNameFromParsed: { id: 'WAWebVcardGetNameFromParsed', expect: ['vcardGetNameFromParsed'] },
    vcardParsingUtils: { id: 'WAWebVcardParsingUtils', expect: ['parseVcard'] },
    wap: { id: 'WAWap', expect: ['generateId', 'wap'] },
    widFactory: { id: 'WAWebWidFactory', expect: ['asUserWidOrThrow', 'createWid', 'createWidFromWidLike'], critical: true },
    widToJid: { id: 'WAWebWidToJid', expect: ['widToGroupJid', 'widToUserJid'] },
} as const satisfies Record<string, WAModuleSpec>;

/** Chave lógica de um módulo — use sempre isto, nunca a string do bundle. */
export type WAModuleKey = keyof typeof WA_MODULES;

/** Todas as chaves, para varredura e validação. */
export const WA_MODULE_KEYS = Object.keys(WA_MODULES) as WAModuleKey[];

/** Módulos cuja ausência de membro é fatal. */
export const CRITICAL_MODULE_KEYS = WA_MODULE_KEYS.filter(
    (k) => 'critical' in WA_MODULES[k],
);

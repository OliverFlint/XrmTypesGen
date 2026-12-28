import { choices } from './types/Xrm/Choices';

export async function retrieveContact(id: string) {
  const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
  const contact = await api.retrieveRecord(
    'contact',
    id,
    '?$select=firstname,lastname,mobilephone,preferredcontactmethodcode',
  );
  return {
    firstName: contact.firstname ?? null,
    lastName: contact.lastname ?? null,
    mobilePhone: contact.mobilephone ?? null,
    prefersEmail: contact.preferredcontactmethodcode === choices.contact.preferredcontactmethodcode.Email,
  };
}

export async function createContact(firstName: string, lastName: string) {
  const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
  const data: Xrm.Ext.WebApi.CreateData['contact'] = {
    firstname: firstName,
    lastname: lastName,
    preferredcontactmethodcode: choices.contact.preferredcontactmethodcode.Email,
  };
  const contact = await api.createRecord('contact', data);
  return contact.id;
}

export async function updateContactMobile(id: string, mobilePhone: string | null) {
  const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
  const data: Xrm.Ext.WebApi.UpdateData['contact'] = { mobilephone: mobilePhone };
  await api.updateRecord('contact', id, data);
}

export async function listContacts() {
  const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
  const names: Array<string | null | undefined> = [];
  let options: string | undefined = '?$select=firstname,lastname';
  do {
    const page = await api.retrieveMultipleRecords('contact', options, 50);
    for (const contact of page.entities) {
      names.push(contact.firstname ?? contact.lastname);
    }
    options = nextPageOptions(page.nextLink);
  } while (options);
  return names;
}

function nextPageOptions(nextLink: string | undefined) {
  if (!nextLink) return undefined;
  const query = nextLink.indexOf('?');
  return query === -1 ? undefined : nextLink.slice(query);
}

export function deleteContact(id: string) {
  const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
  return api.deleteRecord('contact', id);
}

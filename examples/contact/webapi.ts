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
  const page = await api.retrieveMultipleRecords('contact', '?$select=firstname,lastname', 50);
  return page.entities.map(contact => contact.firstname ?? contact.lastname);
}

export function deleteContact(id: string) {
  const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
  return api.deleteRecord('contact', id);
}

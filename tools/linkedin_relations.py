"""Enregistre TES relations LinkedIn (nom, lien, entreprise, poste) via l'API officielle de portabilité (UE/EEE/Suisse).

À lancer sur ton ordinateur : python linkedin_relations.py
Le jeton se génère sur le portail développeur LinkedIn (produit « Member Data Portability API (Member) »,
autorisation r_dma_portability_self_serve). Il est demandé à l'écran, sans affichage, et n'est pas enregistré.
"""
import csv
import getpass
import json
import urllib.error
import urllib.request

URL = "https://api.linkedin.com/rest/memberSnapshotData?q=criteria&domain=CONNECTIONS&start={}"
OUTPUT = "relations_linkedin.csv"


def page(token: str, start: int) -> list[dict]:
    request = urllib.request.Request(URL.format(start), headers={"Authorization": "Bearer " + token, "Linkedin-Version": "202312"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            body = json.load(response)
    except urllib.error.HTTPError as error:
        if start and error.code == 404:  # « No data found » : fin de la liste
            return []
        raise SystemExit(f"LinkedIn a répondu {error.code} : {error.read(300).decode('utf-8', 'replace')}")
    return [row for element in body.get("elements", []) for row in element.get("snapshotData", [])]


def main() -> None:
    token = getpass.getpass("Jeton LinkedIn (invisible à la saisie) : ").strip()
    rows: list[dict] = []
    for start in range(2000):
        found = page(token, start)
        if not found:
            break
        rows += found
    if not rows:
        raise SystemExit("Aucune relation renvoyée.")
    fields = list(dict.fromkeys(key for row in rows for key in row if "mail" not in key.lower()))
    with open(OUTPUT, "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
    print(f"{len(rows)} relations enregistrées dans {OUTPUT}. Importe ce fichier dans le panneau « Contacts ».")


if __name__ == "__main__":
    main()

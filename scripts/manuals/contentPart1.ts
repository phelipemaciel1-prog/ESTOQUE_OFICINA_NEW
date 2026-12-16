import type { ModuleManualSpec } from './pdfBuilder.ts';

export const MODULES_PART_1: ModuleManualSpec[] = [
  // =========================================================================
  // MÓDULO 01 — VISÃO GERAL, TELA INICIAL (HOME HUB) E PERFIS DE ACESSO
  // =========================================================================
  {
    code: '01',
    fileName: '01_Manual_Visao_Geral_Inicio_e_Perfis.pdf',
    shortName: 'Visão Geral, Início e Perfis',
    title: 'Visão Geral do Sistema, Tela Inicial e Perfis de Acesso',
    subtitle:
      'Arquitetura da plataforma Refrimaxx Gerenciador, navegação pelo Home Hub, Mural de Recados, Busca Global, Notificações, Matriz de Perfis e Regras de Segurança.',
    category: 'Fundamentos & Governança',
    audience: 'Todos os colaboradores (Administradores, Supervisores, Operadores, Técnicos, Auditores e Consulta)',
    prerequisites: 'Usuário ativo cadastrado pelo Administrador e navegador atualizado (Chrome, Edge ou Safari)',
    accentRgb: [37, 99, 235],
    overviewBullets: [
      'Visão integrada de ponta a ponta: como Estoque, Oficina, Peças, Rotas, Fiscal e Auditoria se conectam pelo número do RG.',
      'Guia da Tela Inicial (Home Hub): atalhos rápidos, indicadores do turno, widget de Rotas do Dia e Mural de Recados da equipe.',
      'Busca Global instantânea por RG, Série, Modelo, Cliente/PDV ou OS e Central de Notificações em tempo real.',
      'Matriz completa de Perfis de Acesso (Administrador, Supervisor, Operador, Técnico, Consulta e Auditor) e permissões reais.',
      'Regras de Ouro de segurança, proteção de dados, boas práticas de senha e solução de problemas comuns de login.',
    ],
    sections: [
      {
        title: 'Objetivo e Arquitetura Integrada do Sistema',
        subtitle: 'Como os 10 módulos da Refrimaxx trabalham sobre uma única base de verdade',
        blocks: [
          {
            type: 'paragraph',
            text: 'O Refrimaxx Gerenciador é a plataforma central de operação, controle patrimonial, manutenção em oficina, logística de campo e conformidade fiscal para equipamentos de refrigeração (Ambev, Labasque e parceiros Metalfrio). Em vez de planilhas isoladas que perdem histórico, cada equipamento possui um identificador único — o RG (ou patrimônio) — que acompanha toda a jornada do ativo dentro da empresa.',
          },
          {
            type: 'workflow',
            title: 'Ciclo de Vida Integrado de um Equipamento no Refrimaxx',
            steps: [
              { step: 'ETAPA 1', label: 'Entrada / Log Smart', owner: 'Estoque' },
              { step: 'ETAPA 2', label: 'Avaliação & OS', owner: 'Oficina + Técnico' },
              { step: 'ETAPA 3', label: 'Peças & Qualidade', owner: 'Almox. + Escritório' },
              { step: 'ETAPA 4', label: 'NF Retorno / Rota', owner: 'Fiscal / Logística' },
              { step: 'ETAPA 5', label: 'PDV & Auditoria', owner: 'Campo / Relatórios' },
            ],
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Chave Única (RG)',
                text: 'Ao cadastrar ou importar um RG no Estoque, ele fica imediatamente rastreável na Oficina, no Almoxarifado de Peças (RG de origem de peças retiradas), nas Rotas de Entrega/Recolha, nas Notas Fiscais de Retorno e nos Relatórios.',
              },
              {
                lead: 'Operação Desktop + Celular',
                text: 'O escritório opera em telas completas de gestão (tabelas, Kanban, conferência rápida, relatórios e importações), enquanto os técnicos de bancada e auditores de campo utilizam interfaces otimizadas para celular.',
              },
              {
                lead: 'Persistência Segura',
                text: 'Todos os registros ficam gravados no banco de dados SQLite local do servidor com rotinas automáticas de backup, histórico de auditoria (quem fez e quando) e proteção contra exclusão acidental.',
              },
            ],
          },
        ],
      },
      {
        title: 'Primeiro Acesso, Login e Troca de Tema',
        subtitle: 'Como entrar com segurança pelo computador ou pelo celular',
        blocks: [
          {
            type: 'steps',
            title: 'Passo a Passo para Acessar o Sistema',
            items: [
              {
                title: 'Abra o endereço oficial do Refrimaxx',
                detail:
                  'No computador da rede interna, utilize o endereço local configurado pela equipe. Fora da empresa (ou no celular do técnico via 4G/5G), utilize o link seguro de Acesso Remoto (ou escaneie o QR Code gerado em Configurações).',
              },
              {
                title: 'Informe seu Usuário e Senha',
                detail:
                  'Digite exatamente o nome de usuário cadastrado (sem espaços extras) e sua senha pessoal. Caso erre a senha, verifique se a tecla Caps Lock está ativada.',
              },
              {
                title: 'Confira seu Perfil e Direcionamento Inicial',
                detail:
                  'Usuários de escritório (Administrador, Supervisor, Operador) caem na Tela Inicial (Home Hub). Técnicos de bancada podem ser direcionados diretamente à sua fila móvel de Ordens de Serviço.',
              },
              {
                title: 'Ajuste o Tema Visual (Claro ou Escuro)',
                detail:
                  'No canto superior direito ou no menu lateral, clique no ícone de Sol/Lua para alternar entre Modo Claro (ideal para ambientes muito iluminados e impressão) e Modo Escuro (conforto visual em turnos longos).',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'rule',
            title: 'Login Individual e Intransferível',
            text: 'Nunca compartilhe usuário e senha entre colegas. O sistema registra o autor de cada abertura de OS, parecer técnico, aprovação de conferência, saída de peça e alteração de estoque. O uso do login próprio protege o profissional e garante auditoria confiável.',
          },
        ],
      },
      {
        title: 'Conhecendo a Tela Inicial (Home Hub)',
        subtitle: 'Seu painel de comando diário ao abrir o Refrimaxx',
        blocks: [
          {
            type: 'paragraph',
            text: 'A Tela Inicial (Home Hub) reúne os indicadores mais importantes do dia em um único lugar, evitando que o operador precise abrir vários menus para saber o que exige atenção imediata.',
          },
          {
            type: 'table',
            title: 'Elementos Principais do Home Hub',
            headers: ['Elemento', 'Função Operacional', 'Quem Usa Mais'],
            colWidths: [40, 96, 42],
            rows: [
              [
                'Menu Lateral Inteligente',
                'Exibe apenas os módulos liberados para o seu perfil, agrupados por área: Principal, Movimentação & Controle, Gestão Fiscal & Reversa, Operações de Campo e Administração.',
                'Todos os perfis',
              ],
              [
                'Cards de Resumo do Dia',
                'Mostram rapidamente totais de equipamentos em estoque, OS abertas/avaliadas na oficina, pedidos de peças pendentes e rotas programadas.',
                'Admin, Supervisor, Operador',
              ],
              [
                'Widget Rotas do Dia',
                'Exibe a programação diária de entregas (P) e recolhas (R) por CDD (Brasília/Gama), com atalho direto para abrir a gestão completa de rotas.',
                'Logística e Supervisão',
              ],
              [
                'Mural de Recados',
                'Quadro coletivo da equipe para comunicados rápidos de turno (ex.: caminhão chegando, prioridade Metalfrio, peça crítica liberada). Permite fixar avisos importantes e remover recados concluídos.',
                'Escritório e Oficina',
              ],
              [
                'Barra de Busca Global',
                'Campo no topo para localizar instantaneamente qualquer RG, número de série, modelo ou OS sem precisar navegar até o módulo.',
                'Todos os perfis',
              ],
              [
                'Sino de Notificações',
                'Central de alertas em tempo real (novas OS, respostas de técnicos, pedidos de peças atendidos, recados e pendências de aprovação).',
                'Escritório e Técnicos',
              ],
            ],
          },
        ],
      },
      {
        title: 'Mapa Completo de Módulos do Menu Lateral',
        subtitle: 'Onde encontrar cada ferramenta dentro do Refrimaxx Gerenciador',
        blocks: [
          {
            type: 'table',
            title: 'Guia de Navegação por Grupo de Menu',
            headers: ['Grupo', 'Módulo no Menu', 'Para que Serve (Resumo)', 'Manual'],
            colWidths: [34, 42, 82, 20],
            rows: [
              ['Principal', 'Início', 'Painel geral, indicadores rápidos, Rotas do Dia e Mural de Recados.', 'Mód. 01'],
              ['Principal', 'Painel de Estoque', 'Cadastro completo, busca por RG, etiquetas, status visuais e ficha do equipamento.', 'Mód. 02'],
              ['Principal', 'Estoque Labasque', 'Visão segregada e dedicada exclusivamente aos equipamentos da operação Labasque.', 'Mód. 02'],
              ['Principal', 'Oficina Mecânica', 'Abertura/controle de OS, Kanban, Conferência Rápida, Lote Metalfrio e Cold.', 'Mód. 03'],
              ['Principal', 'Painel do Técnico', 'Interface simplificada para celular: 3 filas, bancada, parecer, 7 fotos e peças.', 'Mód. 04'],
              ['Principal', 'Estoque de Peças', 'Almoxarifado da oficina, endereçamento físico, pedidos dos técnicos e inventário.', 'Mód. 05'],
              ['Principal', 'Gestão de Rotas', 'Rotas AMBEV/LABASQUE (P e R), PDVs, impressão separada e relatórios.', 'Mód. 06'],
              ['Movimentação', 'Importar Log Smart', 'Conciliação de planilhas do Log Smart com proteção de campos travados.', 'Mód. 07'],
              ['Movimentação', 'Scanner / Câmera', 'Leitura de código de barras, QR Code e OCR de etiquetas de RG pelo celular/PC.', 'Mód. 07'],
              ['Movimentação', 'Inventário Físico', 'Contagem cíclica de galpão, apuração de divergências e aprovação gerencial.', 'Mód. 07'],
              ['Movimentação', 'Histórico de Saídas', 'Rastreamento de saídas normais, contingências e outras movimentações.', 'Mód. 07'],
              ['Fiscal & Reversa', 'NF Retorno / Armaz.', 'Importação de XML/ZIP em lote, vínculo fiscal em massa e controle de notas.', 'Mód. 08'],
              ['Fiscal & Reversa', 'Sucatas / Coleta', 'Classificação de retidos/sucatas, etapas Metalfrio e Manifesto PDF assinado.', 'Mód. 08'],
              ['Campo & Adm.', 'Auditoria de Campo', 'Vistorias fotográficas em PDVs, formulário configurável e relatórios PDF/Excel.', 'Mód. 09'],
              ['Campo & Adm.', 'Diárias & Adiant.', 'Controle de diárias, carga/descarga, adiantamentos e fechamento de acertos.', 'Mód. 09'],
              ['Administração', 'Relatórios / Config.', 'Central PDF/Excel, Usuários, Catálogos, Backups automáticos e Acesso Remoto.', 'Mód. 10'],
            ],
          },
        ],
      },
      {
        title: 'Perfis de Acesso e Matriz Real de Permissões',
        subtitle: 'O que cada perfil pode visualizar, editar, aprovar ou excluir no sistema',
        blocks: [
          {
            type: 'paragraph',
            text: 'O controle de acesso do Refrimaxx é baseado em perfis (RBAC — Role-Based Access Control) configurados diretamente no servidor. Além dos padrões abaixo, o Administrador pode personalizar permissões finas por usuário na tela de Configurações > Usuários.',
          },
          {
            type: 'table',
            title: 'Matriz Oficial de Perfis e Permissões Padrão',
            headers: ['Perfil', 'Estoque & Rotas', 'Oficina & Peças', 'Fiscal, Auditoria & Diárias', 'Adm. & Backup'],
            colWidths: [28, 38, 40, 40, 32],
            rows: [
              [
                'ADMINISTRADOR',
                'Acesso total: criar, editar, excluir, lote, Log Smart e rotas.',
                'Acesso total: abrir/concluir OS, aprovar conferência, fundir duplicidades, gerir peças.',
                'Acesso total: NF Retorno, Sucatas/Metalfrio, Auditoria (incl. config.) e Diárias.',
                'Total: usuários, senhas, catálogos, backups e túnel remoto.',
              ],
              [
                'SUPERVISOR',
                'Criar, editar, movimentar, aprovar inventário e gerir rotas.',
                'Gerir toda a oficina, conferir OS, aprovar peças e fechar lotes Metalfrio.',
                'Operar NF Retorno, Coleta Metalfrio, Auditoria de Campo e Diárias.',
                'Visualiza relatórios; gestão de backups/usuários restrita ao Admin.',
              ],
              [
                'OPERADOR',
                'Operação diária de estoque, cadastro, saídas, scanner e rotas.',
                'Abrir/editar OS, acompanhar Kanban, recados e atender pedidos de peças.',
                'Lançar NF Retorno, coletas e consultas conforme liberação do perfil.',
                'Sem acesso à gestão de usuários, exclusão crítica ou restauração de backup.',
              ],
              [
                'TECNICO',
                'Consulta básica (sem alterar dados administrativos do estoque).',
                'Foco no Painel do Técnico (celular): ver suas OS, iniciar bancada, parecer, 7 fotos, pedir peças e recados.',
                'Sem acesso a módulos fiscais, financeiros ou diárias.',
                'Sem acesso administrativo.',
              ],
              [
                'AUDITOR',
                'Visualização para conferência (somente leitura onde aplicável).',
                'Consulta de histórico de OS e fotos para conferência de qualidade.',
                'Foco total em Auditoria de Campo: registrar visitas, fotos e gerar relatórios.',
                'Sem acesso administrativo.',
              ],
              [
                'CONSULTA',
                'Somente leitura no estoque, rotas e relatórios liberados.',
                'Somente leitura do andamento da oficina (não abre, não edita e não exclui).',
                'Somente leitura conforme permissão concedida.',
                'Sem acesso administrativo.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: 'Permissões Granulares por Usuário',
            text: 'Precisa liberar apenas o módulo de Diárias ou a aba de Estoque de Peças para um Operador específico? O Administrador pode marcar ou desmarcar permissões individuais sem precisar promover o usuário a Administrador.',
          },
        ],
      },
      {
        title: 'Rotina Diária Recomendada e Solução de Problemas (FAQ)',
        subtitle: 'Checklist de início de turno e respostas rápidas para incidentes de acesso',
        blocks: [
          {
            type: 'checklist',
            title: 'Checklist de Abertura de Turno (Escritório e Supervisão)',
            items: [
              'Acessar o sistema com login individual e verificar o Mural de Recados do turno anterior.',
              'Checar o sino de Notificações para alertas de OS devolvidas, peças solicitadas ou recados pendentes.',
              'Conferir no Home Hub o resumo de Rotas do Dia (AMBEV e LABASQUE) antes da saída dos caminhões.',
              'Verificar na Oficina a barra "Depende do escritório agora" para destravar técnicos imediatamente.',
              'Ao final do dia, encerrar sessões em computadores compartilhados (Sair / Logout).',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'Não consigo fazer login ("Usuário ou senha inválidos").',
                cause: 'Tecla Caps Lock ligada, espaço digitado no final do usuário ou senha alterada recentemente.',
                solution:
                  'Digite novamente verificando maiúsculas/minúsculas. Se persistir, solicite ao Administrador a redefinição de senha em Configurações > Usuários.',
              },
              {
                problem: 'Um módulo não aparece no meu menu lateral.',
                cause: 'O perfil atual não possui permissão habilitada para aquele módulo específico.',
                solution:
                  'Confirme com seu Supervisor se o módulo faz parte da sua função. Se sim, o Administrador habilita a permissão no seu cadastro de usuário.',
              },
              {
                problem: 'A tela parece desatualizada após uma atualização do sistema.',
                cause: 'Cache antigo do navegador segurando arquivos da versão anterior.',
                solution:
                  'Pressione Ctrl + Shift + R no computador (ou recarregue a página fechando e abrindo a aba no celular) para carregar a versão mais recente.',
              },
            ],
          },
        ],
      },
    ],
  },

  // =========================================================================
  // MÓDULO 02 — PAINEL DE ESTOQUE PRINCIPAL E ESTOQUE LABASQUE
  // =========================================================================
  {
    code: '02',
    fileName: '02_Manual_Painel_de_Estoque_e_Labasque.pdf',
    shortName: 'Painel de Estoque e Labasque',
    title: 'Painel de Estoque Principal e Estoque Labasque',
    subtitle:
      'Gestão patrimonial completa por RG, filtros combinados, marcações visuais de status, edição em lote, anexos fotográficos, etiquetas e segregação Labasque.',
    category: 'Gestão Patrimonial & Armazenagem',
    audience: 'Administradores, Supervisores, Operadores de Estoque e Logística',
    prerequisites: 'Permissão de acesso ao Painel de Estoque (e/ou Estoque Labasque)',
    accentRgb: [14, 116, 144],
    overviewBullets: [
      'Cadastro, consulta instantânea por RG/Série/Modelo e anatomia completa da Ficha do Equipamento.',
      'Significado operacional de cada marcação visual: Em Observação, Retrabalho, Aguardando Avaliação, Saída em Contingência, Outras Saídas e Em Análise.',
      'Uso estratégico de filtros combinados, ordenação, visualização de cards/tabela e exportação para Excel/PDF.',
      'Edição em Lote (alteração simultânea de múltiplos RGs), geração de etiquetas de código de barras e gestão de fotos.',
      'Operação do Estoque Labasque (visão segregada), integração automática com a Oficina e proteção de campos travados.',
    ],
    sections: [
      {
        title: 'Estrutura do Painel de Estoque e Visão Labasque',
        subtitle: 'Como o patrimônio físico do galpão é espelhado no sistema',
        blocks: [
          {
            type: 'paragraph',
            text: 'O Painel de Estoque é o coração cadastral do Refrimaxx Gerenciador. Cada linha representa um equipamento físico identificado pelo seu RG. O sistema mantém separação clara entre a operação principal (Ambev / geral) e o módulo dedicado "Estoque Labasque", garantindo que contagens, relatórios e movimentações de cada contrato nunca se misturem indevidamente.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Cards de Indicadores no Topo',
                text: 'Exibem em tempo real o total de ativos no estoque, quantos estão disponíveis, em oficina/avaliação, retidos/sucata, em observação ou aguardando saída.',
              },
              {
                lead: 'Busca Instantânea Multi-campo',
                text: 'Pesquise por RG exato, parte do RG, número de série, modelo, fabricante, localização no galpão, NF ou observações. Aceita leitura direta de leitor de código de barras USB.',
              },
              {
                lead: 'Filtros Combinados',
                text: 'Cruze simultaneamente Status, Categoria/Tipo, Fabricante/Modelo, Origem/Contrato (Ambev, Labasque), Situação Fiscal (Com NF / Sem NF), Condição de Oficina e Localização.',
              },
              {
                lead: 'Estoque Labasque Dedicado',
                text: 'Acessível pelo item próprio no menu lateral, aplica automaticamente o escopo Labasque em filtros, totais, cadastros rápidos e exportações.',
              },
            ],
          },
        ],
      },
      {
        title: 'Marcações Visuais e Status Especiais do Equipamento',
        subtitle: 'Entenda cada selo colorido que aparece na lista e na ficha do RG',
        blocks: [
          {
            type: 'paragraph',
            text: 'Para que qualquer operador reconheça a situação de um equipamento em menos de 2 segundos, o Painel de Estoque utiliza marcações visuais padronizadas. Elas controlam tanto alertas na tela quanto regras de bloqueio ou prioridade.',
          },
          {
            type: 'table',
            title: 'Dicionário Oficial de Status e Marcações Visuais',
            headers: ['Marcação / Status', 'Quando Utilizar', 'Efeito Prático na Operação'],
            colWidths: [42, 66, 70],
            rows: [
              [
                'Aguardando Avaliação',
                'Equipamento recém-chegado de recolha que ainda precisa passar pela triagem/oficina.',
                'Sinaliza fila de avaliação técnica; impede envio acidental para rota como "pronto".',
              ],
              [
                'Em Análise',
                'Equipamento em diagnóstico técnico aprofundado (ex.: teste de 24h de gelo/vazamento).',
                'Mantém visível que o técnico já assumiu o equipamento, evitando cobrança duplicada.',
              ],
              [
                'Equipamento em Observação',
                'Ativo com pendência específica, restrição comercial, avaria estética ou aguardando definição.',
                'Exibe destaque visual de atenção na tabela para que ninguém libere sem ler a observação.',
              ],
              [
                'Retrabalho',
                'Equipamento que retornou do cliente ou reprovou na conferência de qualidade da oficina.',
                'Marca prioridade máxima para correção definitiva e permite rastrear índice de reincidência.',
              ],
              [
                'Saída em Contingência',
                'Equipamento liberado em caráter emergencial/excepcional fora do fluxo padrão de rota.',
                'Fica auditado com motivo e responsável no Histórico de Saídas para conferência posterior.',
              ],
              [
                'Outras Saídas',
                'Transferências entre depósitos, devoluções especiais, empréstimos ou baixas administrativas.',
                'Registra saída controlada com destino detalhado sem distorcer os indicadores de venda/rota.',
              ],
              [
                'Sucata / Retido',
                'Equipamento condenado tecnicamente (PT/irrecuperável) aguardando coleta Metalfrio ou baixa.',
                'Segrega o ativo do estoque bom e alimenta automaticamente o módulo de Sucatas & Coleta.',
              ],
            ],
          },
        ],
      },
      {
        title: 'Cadastro Individual, Ficha Completa e Fotos',
        subtitle: 'Como cadastrar corretamente um novo equipamento ou atualizar um RG existente',
        blocks: [
          {
            type: 'steps',
            title: 'Passo a Passo: Cadastrar ou Editar um Equipamento',
            items: [
              {
                title: 'Verifique se o RG já existe',
                detail:
                  'Antes de clicar em "Novo Equipamento", digite o RG na barra de busca. Se o equipamento já estiver no histórico (mesmo que tenha saído antes), reabra/atualize o registro em vez de criar duplicidade.',
              },
              {
                title: 'Preencha os Dados de Identificação',
                detail:
                  'Informe RG (apenas números/padrão oficial), Número de Série, Modelo, Fabricante (ex.: Metalfrio, Imbera, Hussmann), Voltagem (110V/220V), Tipo/Categoria e Operação (Ambev ou Labasque).',
              },
              {
                title: 'Defina Localização e Condição Física',
                detail:
                  'Selecione o endereço/setor no galpão, status atual, eventual marcação especial (Observação, Retrabalho, Aguardando Avaliação) e preencha observações objetivas.',
              },
              {
                title: 'Anexe Evidências Fotográficas',
                detail:
                  'Na aba de Fotos da ficha do equipamento, anexe fotos nítidas da etiqueta de RG, frente do equipamento e eventuais avarias de chegada. Essas fotos protegem a empresa em contestações.',
              },
              {
                title: 'Salve e Gere a Etiqueta (se necessário)',
                detail:
                  'Após salvar, utilize o botão de Etiqueta / Código de Barras para imprimir a identificação física e colar no equipamento, facilitando futuras leituras no Scanner.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Campos Protegidos contra Sobrescrita do Log Smart',
            text: 'Alterações manuais importantes feitas pela equipe (como Status de Oficina, Observações internas e Classificações) são protegidas para não serem apagadas na próxima importação do Log Smart. Consulte o Módulo 07 para detalhes da conciliação.',
          },
        ],
      },
      {
        title: 'Edição em Lote, Etiquetas e Vínculo Automático com a Oficina',
        subtitle: 'Ferramentas de produtividade para grandes volumes no galpão',
        blocks: [
          {
            type: 'subhead',
            text: '1. Edição em Lote (Ações Múltiplas)',
          },
          {
            type: 'paragraph',
            text: 'Quando dezenas de equipamentos chegam no mesmo caminhão ou mudam de corredor ao mesmo tempo, selecione as caixas de marcação (checkboxes) à esquerda de cada linha e clique em "Edição em Lote". Você pode atualizar em uma única ação: Localização, Status, Marcações especiais, Lote/NF ou enviar um grupo para avaliação.',
          },
          {
            type: 'subhead',
            text: '2. Vínculo Direto com a Oficina Mecânica',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Abrir OS a partir da Ficha',
                text: 'Diretamente da ficha do equipamento no estoque, é possível abrir uma Ordem de Serviço já preenchida com RG, Modelo, Voltagem e Histórico.',
              },
              {
                lead: 'Sincronização de Retorno',
                text: 'Quando a Oficina conclui e aprova a OS (ou classifica como Sucata/Metalfrio), o histórico do RG fica automaticamente visível na ficha do estoque.',
              },
              {
                lead: 'Impressão de Etiquetas',
                text: 'Permite gerar etiquetas individuais ou em folha múltipla com código de barras/QR do RG, modelo e data de entrada para padronização visual do galpão.',
              },
            ],
          },
        ],
      },
      {
        title: 'Boas Práticas, Checklist e Solução de Problemas (FAQ)',
        subtitle: 'Mantendo a acuracidade do estoque acima de 99%',
        blocks: [
          {
            type: 'checklist',
            title: 'Checklist de Controle Patrimonial',
            items: [
              'Todo equipamento recebido fisicamente deve ter RG conferido na etiqueta metálica antes de entrar no galpão.',
              'Equipamentos Labasque devem ser registrados e movimentados com a operação Labasque corretamente marcada.',
              'Sempre preencher o motivo ao aplicar "Saída em Contingência", "Outras Saídas" ou "Equipamento em Observação".',
              'Etiquetas danificadas ou ilegíveis devem ser reimpressas imediatamente pelo botão de Etiqueta do sistema.',
              'Realizar conciliação semanal entre Estoque Físico (Inventário) e Estoque Sistêmico (Log Smart).',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'Pesquisei um RG e ele não aparece no Painel de Estoque.',
                cause: 'Pode haver um filtro ativo (ex.: status, Labasque ou "somente disponíveis") ocultando o registro, ou o RG está em Histórico de Saídas.',
                solution:
                  'Clique em "Limpar Filtros" no topo do painel e pesquise apenas os números do RG. Verifique também a aba Histórico de Saídas e o Estoque Labasque.',
              },
              {
                problem: 'O sistema alertou que o RG já existe ao tentar cadastrar.',
                cause: 'O equipamento já possui cadastro anterior no banco de dados (regra anti-duplicidade patrimonial).',
                solution:
                  'Não cadastre com ponto, zero extra ou letra inventada. Pesquise o RG original, abra a ficha e atualize o status/entrada mantendo todo o histórico.',
              },
              {
                problem: 'Preciso alterar 40 equipamentos de setor sem abrir um por um.',
                cause: 'Operação em volume que deve usar o recurso de lote.',
                solution:
                  'Filtre os 40 equipamentos, marque a caixa de seleção múltipla, clique em "Edição em Lote", escolha apenas o campo "Localização" e confirme.',
              },
            ],
          },
        ],
      },
    ],
  },

  // =========================================================================
  // MÓDULO 03 — OFICINA MECÂNICA: PAINEL DO ESCRITÓRIO E GESTÃO DE OS
  // =========================================================================
  {
    code: '03',
    fileName: '03_Manual_Oficina_Escritorio_e_OS.pdf',
    shortName: 'Oficina — Escritório e OS',
    title: 'Oficina Mecânica: Painel do Escritório e Gestão de OS',
    subtitle:
      'Fluxo colaborativo completo Escritório <-> Técnico: Esteira 1->4, Quadro Kanban, Barra "Depende do escritório agora", Conferência Rápida, Recados, Anti-Duplicidade de RG, Metalfrio e Cold.',
    category: 'Manutenção & Controle de Qualidade (CMMS)',
    audience: 'Administradores, Supervisores e Operadores de Escritório da Oficina',
    prerequisites: 'Permissão de Oficina Mecânica (Visualizar/Gerenciar OS)',
    accentRgb: [29, 78, 216],
    overviewBullets: [
      'Esteira Oficial 1 -> 4 (Em Aberto, Avaliadas, Orç. Encerrados, Concluídas) e a aba Antigas / Outro Téc.',
      'Visão dupla "Tabela | Quadro (Kanban)" com 5 colunas operacionais e filtro "Bola comigo" para saber exatamente quem precisa agir.',
      'Barra de Prioridade "Depende do escritório agora": conferências pendentes, pedidos de peças, OS paradas e recados dos técnicos.',
      'Gaveta de Conferência Rápida (grade de fotos 2x2, barra de prontidão, Aprovar e Concluir ou Devolver com recado) + Recados da OS.',
      'Regra Anti-Duplicidade de RG + ferramenta segura de Fusão de Duplicidades (sem perder fotos, peças nem histórico).',
      'Lote Metalfrio, Conciliação Cold, Checklist PDF Ambev, QR Code, Histórico por RG, KPIs/SLA e Resumo Semanal.',
    ],
    sections: [
      {
        title: 'Fluxo Colaborativo Escritório <-> Técnico (Visão Geral)',
        subtitle: 'Como escritório e bancada trabalham juntos sem retrabalho e sem WhatsApp perdido',
        blocks: [
          {
            type: 'paragraph',
            text: 'A Oficina Mecânica do Refrimaxx foi desenhada como um fluxo de parceria em tempo real: o escritório abre, prioriza, fornece peças, confere qualidade e fecha burocracias (Metalfrio/Cold/Ambev), enquanto o técnico foca 100% na bancada pelo celular (diagnóstico, fotos e reparo). O sistema deixa explícito a cada instante de quem é a vez de agir ("Bola comigo").',
          },
          {
            type: 'workflow',
            title: 'Esteira Completa da Ordem de Serviço (OS)',
            steps: [
              { step: 'PASSO 1', label: 'Abertura / Triagem', owner: 'Escritório' },
              { step: 'PASSO 2', label: 'Bancada & Parecer', owner: 'Técnico (Celular)' },
              { step: 'PASSO 3', label: 'Peças / Orçamento', owner: 'Almox. + Escritório' },
              { step: 'PASSO 4', label: 'Conferência Rápida', owner: 'Escritório' },
              { step: 'PASSO 5', label: 'OS Concluída / SLA', owner: 'Liberado p/ Estoque' },
            ],
          },
          {
            type: 'callout',
            tone: 'tip',
            title: 'Barra "Depende do escritório agora"',
            text: 'No topo da Oficina, a barra de ação imediata conta em tempo real tudo que está travado esperando o escritório: (1) OS esperando conferência, (2) OS paradas com técnico aguardando retorno, (3) Pedidos de peças pendentes e (4) Recados novos enviados por técnicos. Clique em qualquer contador para filtrar a lista instantaneamente.',
          },
        ],
      },
      {
        title: 'As 4 Etapas da Esteira e o Quadro Kanban ("Tabela | Quadro")',
        subtitle: 'Escolha entre a visão analítica em Tabela ou a gestão visual em 5 colunas',
        blocks: [
          {
            type: 'subhead',
            text: '1. Abas da Esteira Principal (1 -> 4)',
          },
          {
            type: 'table',
            title: 'Significado Oficial de Cada Aba da Oficina',
            headers: ['Etapa / Aba', 'O que Entra Aqui', 'Próxima Ação Esperada'],
            colWidths: [40, 74, 64],
            rows: [
              [
                '1. Em Aberto',
                'OS recém-abertas, na fila do técnico ou em execução na bancada (ainda sem finalização).',
                'Técnico inicia bancada, preenche parecer, tira fotos ou pede peças.',
              ],
              [
                '2. Avaliadas',
                'OS onde o técnico já deu parecer / marcou "Terminei" e aguarda revisão ou orçamento.',
                'Escritório abre Conferência Rápida, verifica fotos/parecer e aprova ou devolve.',
              ],
              [
                '3. Orç. Encerrados',
                'OS com orçamento Metalfrio/Cold encerrado aguardando finalização administrativa ou fechamento.',
                'Conferir número de OS Metalfrio/Lote e concluir a OS.',
              ],
              [
                '4. Concluídas',
                'OS 100% finalizadas e validadas, prontas para retorno ao estoque bom ou baixa.',
                'Gerar Checklist PDF Ambev, relatórios de produtividade e SLA.',
              ],
              [
                'Antigas / Outro Téc.',
                'Chamados históricos, transferidos ou fora do filtro ativo do técnico principal.',
                'Consulta histórica, reabertura controlada ou auditoria.',
              ],
            ],
          },
          {
            type: 'subhead',
            text: '2. Alternador "Tabela | Quadro (Kanban)" e Filtro "Bola comigo"',
          },
          {
            type: 'paragraph',
            text: 'No cabeçalho da Oficina, alterne livremente entre "Tabela" (ideal para conferência em massa, Metalfrio e exportações) e "Quadro" (Kanban visual com 5 colunas operacionais). O filtro rápido "Bola comigo" destaca apenas os cartões que dependem de uma decisão do escritório naquele momento.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Coluna 1 — Fila do Técnico',
                text: 'OS abertas aguardando o técnico clicar em "Iniciar Bancada".',
              },
              {
                lead: 'Coluna 2 — Em Bancada',
                text: 'Equipamentos que o técnico já está mexendo neste momento (com cronômetro/horário de início).',
              },
              {
                lead: 'Coluna 3 — Paradas / Aguardando',
                text: 'OS pausadas por falta de peça, aprovação Metalfrio, dúvida técnica ou outro motivo justificado.',
              },
              {
                lead: 'Coluna 4 — Aguardando Conferência (Escritório)',
                text: 'O técnico clicou em "Terminei". Agora a bola está com o escritório para conferir fotos e parecer.',
              },
              {
                lead: 'Coluna 5 — Orç. Encerrado / Concluídas',
                text: 'Equipamentos aprovados, prontos para expedição ou faturamento/lote.',
              },
            ],
          },
        ],
      },
      {
        title: 'Abertura de OS, Regra Anti-Duplicidade de RG e Fusão Segura',
        subtitle: 'Como impedir chamados duplicados e unificar RGs repetidos sem perder nenhum dado',
        blocks: [
          {
            type: 'steps',
            title: 'Como Abrir uma Nova Ordem de Serviço',
            items: [
              {
                title: 'Clique em "Nova OS" e digite o RG',
                detail:
                  'Ao informar o RG, o sistema busca automaticamente Modelo, Série, Voltagem e Cliente no Estoque — e verifica em tempo real se já existe uma OS aberta para aquele mesmo RG.',
              },
              {
                title: 'Atenção ao Alerta Anti-Duplicidade',
                detail:
                  'Se já houver uma OS aberta para o RG, o sistema bloqueia/alerta imediatamente e oferece o botão para ABRIR A OS EXISTENTE em vez de criar uma segunda ficha concorrente.',
              },
              {
                title: 'Atribua Técnico, Prioridade e Descrição Inicial',
                detail:
                  'Selecione o técnico responsável, informe o sintoma reportado pelo PDV/recolha, número da OS Cold/Metalfrio (se já houver) e salve.',
              },
              {
                title: 'Imprima a Etiqueta QR Code (opcional)',
                detail:
                  'Cole a etiqueta com QR Code no equipamento para que o técnico localize a OS em 1 segundo usando a câmera do celular.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'rule',
            title: 'Fusão Segura de Duplicidades (Zero Perda de Dados)',
            text: 'Caso existam OS antigas duplicadas para o mesmo RG (ex.: criadas em importações anteriores), use o botão "Duplicidades" no painel da Oficina. O assistente mostra lado a lado as fichas do mesmo RG, permite escolher a OS principal e FUNDE automaticamente todas as fotos, histórico de peças, pareceres, recados e observações dentro da ficha principal antes de arquivar a cópia excedente.',
          },
        ],
      },
      {
        title: 'Gaveta de Conferência Rápida e Recados da OS (Escritório <-> Técnico)',
        subtitle: 'Valide uma OS em menos de 30 segundos sem trocar de tela',
        blocks: [
          {
            type: 'paragraph',
            text: 'Quando um técnico finaliza o serviço na bancada, o escritório não precisa mais abrir várias janelas para conferir tudo. Basta clicar em "Conferir" no cartão ou linha da OS para abrir a Gaveta Lateral de Conferência Rápida.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Barra de Prontidão (5 Itens)',
                text: 'Mostra de forma visual o que já foi cumprido pelo técnico: (1) Parecer Técnico preenchido, (2) Foto Checklist, (3) Foto Equipamento, (4) Foto RG e (5) Foto Equipamento Pronto.',
              },
              {
                lead: 'Grade de Fotos 2x2 com Zoom',
                text: 'Visualização imediata das fotos obrigatórias e complementares com ampliação em 1 clique para conferir número de RG e acabamento do serviço.',
              },
              {
                lead: 'Botão "Aprovar e Concluir"',
                text: 'Valida a qualidade do serviço, move a OS para Concluída/próxima etapa e registra quem aprovou e em qual horário.',
              },
              {
                lead: 'Botão "Devolver para o Técnico"',
                text: 'Se faltou foto nítida, parecer completo ou ficou detalhe pendente, devolve a OS para a fila do técnico exigindo um motivo claro — que aparece destacado no celular dele.',
              },
              {
                lead: 'Recados da OS (Chat Estruturado)',
                text: 'Cada OS possui uma linha do tempo de Recados entre Escritório e Técnico (com autor, data/hora e indicador de não lido). Tudo fica salvo permanentemente no histórico do RG.',
              },
            ],
          },
        ],
      },
      {
        title: 'Lote Metalfrio, Conciliação Cold, Checklist PDF e KPIs',
        subtitle: 'Ferramentas administrativas e indicadores de desempenho da oficina',
        blocks: [
          {
            type: 'table',
            title: 'Recursos Avançados do Painel do Escritório',
            headers: ['Ferramenta', 'Finalidade Principal', 'Como Operar'],
            colWidths: [38, 68, 72],
            rows: [
              [
                'Lote Metalfrio',
                'Agrupar OS elegíveis para envio, aprovação de orçamento e faturamento Metalfrio.',
                'Selecione as OS prontas, vincule o número do Lote Metalfrio e acompanhe o status de aprovação.',
              ],
              [
                'Conciliação Cold',
                'Cruzar planilhas/chamados do portal Cold com as OS abertas no Refrimaxx.',
                'Importe o arquivo do Cold para identificar OS faltantes, números divergentes ou chamados já encerrados.',
              ],
              [
                'Checklist PDF Ambev',
                'Emitir documento oficial de revisão técnica com dados do RG, parecer e fotos.',
                'Dentro da OS ou da conferência, clique em "Checklist PDF" para baixar/imprimir o laudo padrão.',
              ],
              [
                'Histórico Completo por RG',
                'Ver todas as passagens anteriores de um equipamento pela oficina (detecção de reincidência).',
                'Clique no RG da OS para abrir a linha do tempo completa de reparos, peças trocadas e técnicos.',
              ],
              [
                'KPIs, SLA e Resumo Semanal',
                'Medir produtividade por técnico, tempo médio de atendimento (MTTR), retrabalho e gargalos.',
                'Abra o painel de KPIs/Resumo Semanal para reuniões de alinhamento e metas da oficina.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: 'Destravamento Automático de OS Parada por Peça',
            text: 'Quando o técnico pausa uma OS pelo motivo "Aguardando Peça" e solicita a peça pelo sistema, assim que o almoxarifado marca o pedido como ATENDIDO, o sistema destrava automaticamente a OS, registra a liberação no histórico e exibe um aviso verde no celular do técnico ("Peça separada — pronto para retomar").',
          },
        ],
      },
      {
        title: 'Checklist de Gestão da Oficina e Solução de Problemas (FAQ)',
        subtitle: 'Rotina diária do escritório para manter a oficina fluindo sem gargalos',
        blocks: [
          {
            type: 'checklist',
            title: 'Rotina Diária Recomendada (Escritório da Oficina)',
            items: [
              'Manhã (08h00): Zerar a barra "Depende do escritório agora" (pedidos de peças, recados e OS paradas).',
              'Meio do turno (11h30): Conferir no Kanban a coluna "Aguardando Conferência" usando a Conferência Rápida.',
              'Tarde (15h00): Verificar o indicador de "Duplicidades" e fundir eventuais RGs duplicados.',
              'Final do dia (17h30): Conciliar novas OS do Cold/Metalfrio e priorizar a fila do dia seguinte.',
              'Sexta-feira: Exportar o Resumo Semanal e revisar SLA / equipamentos reincidentes com a equipe.',
            ],
          },
          {
            type: 'faq',
            items: [
              {
                problem: 'O técnico disse que terminou a OS, mas ela não apareceu em Concluídas.',
                cause: 'Ao clicar em "Terminei" no celular, a OS vai primeiro para "Aguardando Conferência" (Aba Avaliadas) para validação do escritório.',
                solution:
                  'Clique no contador de Conferências na barra superior ou filtre por "Bola comigo", abra a Conferência Rápida e clique em "Aprovar e Concluir".',
              },
              {
                problem: 'Aparecem duas OS abertas para o mesmo RG e estou com medo de excluir uma e perder fotos.',
                cause: 'Duplicidade gerada por importação ou abertura paralela antiga.',
                solution:
                  'Nunca exclua manualmente sem verificar! Use o botão "Duplicidades" e execute a Fusão Segura: o sistema une fotos, pareceres e peças na OS principal sem perder nada.',
              },
              {
                problem: 'Uma OS está parada há dias por peça, mas a peça já chegou.',
                cause: 'O pedido de peça no Almoxarifado ainda está como "Pendente" ou a OS foi pausada manualmente sem pedido vinculado.',
                solution:
                  'No Estoque de Peças > Pedidos, marque o pedido como ATENDIDO (isso destrava a OS automaticamente). Se não havia pedido, envie um Recado na OS e remova a pausa.',
              },
            ],
          },
        ],
      },
    ],
  },
];

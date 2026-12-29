/**
 * What Studio's built-in font files say about themselves: numbers only, measured from the files
 * Roblox Studio installs. Ascent and descent are in ems; `advances` holds, by weight, the widths
 * of the characters from space to `~`, each as two base-36 digits of a thousandth of an em.
 */
export interface RobloxFontMetrics {
  readonly weights: readonly number[]
  readonly italic: boolean
  readonly ascent: number
  readonly descent: number
  readonly advances: Readonly<Record<number, string>>
}

export const ROBLOX_FONTS = {
  BuilderSans: {
    weights: [100, 300, 400, 500, 600, 700, 800],
    italic: false,
    ascent: 0.98,
    descent: 0.28,
    advances: {
      400: '7i6aaujjfen3iv649797badq6a926ab0gkagfmfofwfmfyeagefy7272dqdqdqe8ophhhginioewewiujf6ycygheqo2jgkegfkeh6faecibi6nqgcggf49cb09cc6aw6iewg0eig6fka8g1gb686jde68o2gbfwg0g6alcx9yg1eck2dbebcjbk7ebkfw',
      700: '6y7qcqj1g4oujk7ga6a6bzee7c9q7cbshybbg9gbh0gdh3eohkh38484eeeeeef1pjjkhnitjig0fyj9k07se1i1fqouk0kphfkphtfyfgj6jwqoiahufjahbsahd8bq7ofqh1eth1frb9h4gp7873er78ofgpgeh1h1bjdfb7gffymeewfycxda86dago'
    }
  },
  BuilderExtended: {
    weights: [300, 400, 600, 700, 800],
    italic: false,
    ascent: 0.98,
    descent: 0.28,
    advances: {
      400: '7961anlghjsflf61b5b5e9fl5xc65xe4jmcphmhkjfi6imgajaim6h6kfzfzfzftqekxk3jqkpi3htkalx6gg4j6hlqqlym8jem8jnhqhmlblhsrjik1hmbne4bnemed8lh2ifgcidh6cmifi05v7kgn5vpqi0huifiec8exckhqhlnmh6hceods6edsia',
      700: '727fcplwihu8mc7cc3c3erg870co70evksdki3iek9ixj8gwk2j87k7ogvgvgvgxrqlqkvk7l8ivijksml7egtjwibrdmkmnk8mnk7ililm3m0tok8l5ilcoevcofrera2hxjah9j8i2dojbit6x88hn6yqkitipjaj8dkfpdiijivoxici9fgev7bevj5'
    }
  },
  BuilderMono: {
    weights: [300, 400, 700],
    italic: false,
    ascent: 0.98,
    descent: 0.28,
    advances: {
      400: 'gogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogo',
      700: 'gogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogo'
    }
  },
  Montserrat: {
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    italic: true,
    ascent: 0.968,
    descent: 0.251,
    advances: {
      400: '7a78adjch3n1il5m9595aqfz5wam5w9biea1fsfoidfqgxgdhqgx5w5wfzfzfzfrspjxkyjzmyilhllhml8edxjrgdqjmlnbjynbk3h3fym0jeuvi8hni38u9b8ug0dwgogeiufniugs9fj1is7h7mgp7hthishfiuiub5dkbaiof2ofeuf2e79a869afz',
      700: '7v81c5k0hqodk86e9x9yc2gn7aaq7aawivawgeggj5gjhph8ichp7a7agngngngdsrlal9kdmyinhrlfmg94f1kkgsqjmgngkcngkfhqh6lwkqwbjuisina8awa8godwgoh5j6gfj8hjarjgj78d8jic8dt5j7i7j6j6bzerc3j3gmq1gjgmf3av8lavgn'
    }
  },
  SourceSansPro: {
    weights: [200, 300, 400, 600, 700, 900],
    italic: true,
    ascent: 0.984,
    descent: 0.273,
    advances: {
      400: '5k81btdtdtmwgx6x8f8fbmdt6x8n6x9qdtdtdtdtdtdtdtdtdtdt6x6xdtdtdtbtnjf4gcfvh3endqh5i47bdcg3dik7hzigfqigfteuewhxeblue9d8ez8f9q8fdtdwf2e0fdcoffds84e0f46u6vdr73n1f7f2ffff9nbn9ef4czjyceczbt8f6p8fdt',
      700: '5k9geweoeontij8c9k9kcpeo8c988c9feoeoeoeoeoeoeoeoeoeo8c8ceoeoeocvp3fxgtg6hnf8ekhqiq8de5h2eel6ihj0gkj0h1fgfgihfgmlfrelf19k9f9keodwffenfxczfxee9heufv7o7qf87yntfwfffxfxb2cbanfsejlkeaehcs9k7g9keo'
    }
  },
  Roboto: {
    weights: [100, 300, 400, 500, 700, 900],
    italic: true,
    ascent: 0.928,
    descent: 0.244,
    advances: {
      400: '6w758wh4fmkcha4u9i9obzfr5g7o7bbgfmfmfmfmfmfmfmfmfmfm6q5ve4f9eid4oyi4hbi3i8fsfdixjt7kfchfeyo9jtj4hjj4h4ghgli0hoonhfgpgn7dbe7dbmcj8lf4flejfoeq9nflfb6r6ne36rocfcfuflfs9eec93fbdgkvdsd5ds9e6s9eiw',
      700: '6x7k8xgkfykii84i9r9tclf66sas83aefyfyfyfyfyfyfyfyfyfy7u7ae5fwedduoviphqi6i2fmf8ixjn84fjhnf2ocjmj6hxj6hqh3h7iai6obhnh6gu7qbq7qc5ce97ewfnehfnf19yfvfk7d78eu7do2fkfpfnfpa5ea9efke1kfe5dye5967196i0'
    }
  },
  RobotoCondensed: {
    weights: [300, 400, 700],
    italic: true,
    ascent: 0.928,
    descent: 0.244,
    advances: {
      400: '6d6u8wf8dqhlf34u8q8ubzdt5g6w7babdqdqdqdqdqdqdqdqdqdq6h5ncedbcsbqldg0f5frfvdtdcgfh86ydff5d7kzh7gpfegpereeehfmfkl6fbekei6ya96yabb98ldbdpcudsd08sdpdf6d68cj6dkwdgdydpdw8gco87dfbwi2c7blc78i6s8igd'
    }
  },
  RobotoMono: {
    weights: [100, 200, 300, 400, 500, 600, 700],
    italic: true,
    ascent: 1.048,
    descent: 0.271,
    advances: {
      400: 'gogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogogo'
    }
  },
  Oswald: {
    weights: [200, 300, 400, 500, 600, 700],
    italic: false,
    ascent: 1.193,
    descent: 0.289,
    advances: {
      400: '6d5s7edidnorgu3j8a78b2bj578x58a9edb0dad9dfd8dzaqdvdy5h5zadbjaddjp4doekebenbbavevfl6w8ddrb1iceoezdcf1efd5bhf3e1k9deddbl9ga98mcb9k7qbucfbfcabp7zc3cd6d6ebx6diwc7btcecb8xae8kc8apgcataw9n8c6n8xcf',
      700: '7475a0eudhryfu4q9e94brcg6maq6sbqfaateaeaeke5eyc7ehey7q7xb2cbb2dgqefbgcfngacfc2g6gy8d9pfrcbjkflgafvgagoeacdgcemjdebdpc198bq90d8a88jd8e2d0dzd28wdxe57d7pf17mkxe3dfe1e0anbs9ue0bpglcacgawae7aajdd'
    }
  },
  Merriweather: {
    weights: [300, 400, 700, 900],
    italic: true,
    ascent: 0.984,
    descent: 0.273,
    advances: {
      400: '6l9uh0koibstl09tbybyhvid9bhg7dbzhvc8gmfkhwgiiggchlic9k9kili5ildjtyj8j1i5l2i3h7kkn0b7alk6hmrim7k2i1k7jkgij8kkimrsjshwi6bwbzbwiin799flgve9h9f4b4gvib998tgo99rniggwhggxcqe1bbhkfsnbgjfwfee4bqe4j8'
    }
  },
  Nunito: {
    weights: [200, 300, 400, 600, 700, 800, 900],
    italic: true,
    ascent: 1.011,
    descent: 0.353,
    advances: {
      400: '766dbpgogopuig658q8qcigo6dbt6d7vgogogogogogogngogogo6d6dgogogocbpqk7iqitkjg6fhk4l27492hgf0ndkjl8hxl8j2h5gmk4j7ulhygpge8q7u8qgodw8ceqg6dbg6en94gafs6g6gdw6gnofsffg6g69tdc9gfleaneeeeadz9r799rgo'
    }
  },
  Ubuntu: {
    weights: [300, 400, 500, 700],
    italic: true,
    ascent: 0.932,
    descent: 0.189,
    advances: {
      400: '6f7obmijfonuii6p9090dcfo6u8b6uaofofofofofofofofofofo6u6ufofofob8qeifhvh8jtfvexiojl7hdwhhefo7k8lmgwlmhhesfpj4i8pthjgmfx95ao95fodoageigdcxgdfjaqg2fv7171ei7lnxfygegdgdaqceb6fydylle7dtd3997r99fo'
    }
  },
  TitilliumWeb: {
    weights: [200, 300, 400, 600, 700, 900],
    italic: true,
    ascent: 1.133,
    descent: 0.388,
    advances: {
      400: '646vadfkfkfkj45s7c7cbofk67c660bgfkfkfkfkfkfkfkfkfkfk616wfkfkfkcfr5gkh4f4hxfdemh4ir6u81ftdbncisicghich4f2emhwg6omfieyew95c495fkhk6kdxemc4epe197eaex6363db6fn8exeoenem9mcx9rerddl6ckdfcn9s6e9sfk',
      700: '647sbffkfkfkjh6n8k8kbtfk7bbc74cyfkfkfkfkfkfkfkfkfkfk747rfkfkfkc5r1gqgxf3hqfeergzit7y8eghd4nuj9i4gdi4h8f4emi6grpuftfhes9vdu9vfkh87ge7f4cef9e69xeufd7677eb7inbfdesf4f3acd4a4fddulgd6dwcma17ga1fk'
    }
  },
  Arimo: {
    weights: [400, 500, 600, 700],
    italic: true,
    ascent: 0.905,
    descent: 0.212,
    advances: {
      400: '7q7q9vfgfgopij5b9999atg87q997q7qfgfgfgfgfgfgfgfgfgfg7q7qg8g8g8fgs7ijijk2k2ijgzlmk27qdwijfgn5k2lmijlmk2ijgzk2ijq8ijijgz7q7q7qd1fg99fgfgdwfgfg7qfgfg6666dw66n5fgfgfgfg99dw7qfgdwk2dwdwdw9a789ag8',
      700: '7q99d6fgfgopk26m9999atg87q997q7qfgfgfgfgfgfgfgfgfgfg9999g8g8g8gzr3k2k2k2k2ijgzlmk27qfgk2gzn5k2lmijlmk2ijgzk2ijq8ijijgz997q99g8fg99fggzfggzfg99gzgz7q7qfg7qopgzgzgzgzatfg99gzfglmfgfgdwat7satg8'
    }
  },
  JosefinSans: {
    weights: [100, 200, 300, 400, 500, 600, 700],
    italic: true,
    ascent: 0.75,
    descent: 0.25,
    advances: {
      400: '8s5l9fg2frlok54kb7b99bfa5n8g4oaohb95f5ejevejf5dlejex4x5ngpjxgecrsjjhh6jakxi4gdkvlo8ha5ivhaprn9ntgjonibg6g5kbjzs0ioj7jsa2ata2d7gv7mgaghcoghegajgmfd7277du72mxfdf5ghghagbb9zf6dqiqcxdqcv9t7mabbu'
    }
  },
  Inconsolata: {
    weights: [200, 300, 400, 500, 600, 700, 800, 900],
    italic: false,
    ascent: 0.859,
    descent: 0.19,
    advances: {
      400: 'dwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdwdw'
    }
  },
  FredokaOne: {
    weights: [400],
    italic: false,
    ascent: 0.974,
    descent: 0.236,
    advances: {
      400: '717fbxktd7naks5saoaodzen6mc16lemgwbbgxgwggeqfkflg6fk6m6lhfdahfe8p8l9hyivjkhqhpjujf75f9hrgbo6k0ljhkn2hjg7kbk6lrrrklj2hv9oeo9oemmydegkggedgmfxcig9gt7370ew93nngugog6g6cpdlchguhqm1frgsgaal61ali3'
    }
  },
  Bangers: {
    weights: [400],
    italic: false,
    ascent: 0.883,
    descent: 0.181,
    advances: {
      400: '5f7bbphecam7ev5m9a97br8n5ha05tfbd68wczcqcrcida9feedl5f7a818e87c6rfc1bwbic99h9hdvca5k7rcu8eh7cldpajelccbya2bnajgpbfaobz8ve68pa4b59yc1bwbic99h9hdvc95m7rcu8eh7ckdpajelccbya2bnajgpbfaobz7t6w7lba'
    }
  },
  Creepster: {
    weights: [400],
    italic: false,
    ascent: 0.951,
    descent: 0.218,
    advances: {
      400: '6j5m7ogaa1facx3y696bbgb544au4l9dcp8nc4bwbqbwbib1bxc44l47bxb7bxapj3cdd0bzcmbobscscp8kaedo9xi8edcocbdacvbfbcdhbyg6ckb6am6a9d66abfncnc0chc2byb7b1c2dh94a7cm8ti7e5d2cvdccrb2cidlclhncuc0aw784f78b8'
    }
  },
  LuckiestGuy: {
    weights: [400],
    italic: false,
    ascent: 0.703,
    descent: 0.297,
    advances: {
      400: '5f7rdbguc5k5hi6gatamf2co67am66e1hlase5eoezerfxe2fvff6w6vcnavcnfeihhegiebg7dbdjhehe89e6h2cklzjkhqgkj7guerf3hbh1p8gcgvdja6e1a5dh8e7vhegie9g7g1dkhfhe86e6grcjoyi4hqglj7guesf5gzh2pagjgtdsbe7zb6g0'
    }
  },
  PermanentMarker: {
    weights: [400],
    italic: false,
    ascent: 1.109,
    descent: 0.317,
    advances: {
      400: 'aa79dojjdphwgo7ea1a1iqg35ogx6db5j38yi2fmg6g4dxg0exep6p6thdgbhnfhkcjij3gzgdhffzlxjbecillkhlr2j1kohskohyg0gvjbg8rmhbdpigas9tb7efjpkzg5fxeadtehcni4g68weuhyetmmfohhekhdf1cwdbg9dhmxe3b4f8cg98ddg5'
    }
  },
  IndieFlower: {
    weights: [400],
    italic: false,
    ascent: 0.971,
    descent: 0.488,
    advances: {
      400: 'af456ildg5hpcp2vbq82bgcs3naf5o8mbz8udtbzbgfvc8bgaf8d2d3ldjekb77kmnfmklecklekebfvek4oc7d19neugxgxhghvg3hgg5fvbqjjeub7fvdabzbzafi84te2dtchekecaha6bw4v5kb73ckucsdjehbg9neb94dyaui8cgdjcsay45c8b6'
    }
  },
  PatrickHand: {
    weights: [400],
    italic: false,
    ascent: 1.042,
    descent: 0.312,
    advances: {
      400: '6e6v8fcpe3hveq4k9aa4b8dc5mb85ybrcga3d0cgafbrb3drc1a76g6gb0fwb4a8fadke3f8d7caafdcd06jaaejacgjesfgddi7cmcrd0fafmh4gpcae38fbo88aafv64awbgasaub29zcdbo686jbj7eiwckb7bwcvapap9kb4b4cvcgbrbw9f4w94ep'
    }
  },
  PressStart2P: {
    weights: [400],
    italic: false,
    ascent: 0.839,
    descent: 0.185,
    advances: {
      400: 'fjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfjfj'
    }
  },
  SpecialElite: {
    weights: [400],
    italic: false,
    ascent: 0.703,
    descent: 0.297,
    advances: {
      400: '857o9sffenijis5g7r7uejds9cho9qfhgzfufyfhh0eygcffgng89j95cvhpcvd2ihfagsg3hbhrgth3i5drf1g7grjehgh5fdgqhpgdgihagzhwg6flgg8ofh8ob4iy62fpfpf7grf4d5g7h5fsbkh9f1ighkg7gbfsg3ege6hrgtividghep7n787pfj'
    }
  },
  AmaticSC: {
    weights: [400, 700],
    italic: false,
    ascent: 1.016,
    descent: 0.245,
    advances: {
      400: '4r7298b472f0ch6i5n5wbyb45j7e43988x7n9e988b8s8p8583804x599iab9i6pef9t8y96al6x74ao937i6g8r6vcqaka87oa97v8f8vac91ct7s706v78986y8ga4988p7v7x9o747k9f936l6o966xfrcs9m7b9k826u89a69wbe6x7f746j486jav',
      700: '535r99bpbhg0df7b838icoc75jah81a88x7h9j9a8f967v8c8q7t818aaibzai7efv9q8q9daj7q7dab96757g9w6yclbg9v80b2818j7ab59qdq8g7d798r9z8va3emai8b7x7r9m7w6v9m976a729q7gfldba07t9y876v74a19sbx6r7v848w4u8rd7'
    }
  },
  Kalam: {
    weights: [300, 400, 700],
    italic: false,
    ascent: 1.063,
    descent: 0.531,
    advances: {
      400: 'b5ab97i8euoqjk41dhe09xgo6ccr6l9udw8qg5fvfbexfgctgqdk6u8iezhjfleeqtgwhpgnhxg9ejgzim8md0gff6lxith1f3htg8erevgmeslqhcfzh8clgocibqgw5xd1elcddvciagd7ew6m72d16tm4etcldad697buarddbqipbvd1c8bpa8eygi'
    }
  },
  Michroma: {
    weights: [400],
    italic: false,
    ascent: 1.156,
    descent: 0.266,
    advances: {
      400: '7w7pafkut2zzx063afafj7j063dw63dwqfqfqfqfrsqfqfqxqfqx6363j0j0j0p6uetisnt3tyobngtjtm7tn9rcmkzzvht3r0t3sbt2q0srrszztitirrbadwbaererd1l6m8lbm8l9eclvlr6394j67txklqlqm8m8ddlkhllqljuem3lajzd163d1j0'
    }
  },
  Jura: {
    weights: [300, 400, 500, 600, 700],
    italic: false,
    ascent: 0.965,
    descent: 0.218,
    advances: {
      400: '6z678gg3hsl0h05g7e7easfl5qd4679hgy9ufrggf4gkgkd8gugk675qflflfldgk0h2h8iiivfle2iijs6oeqfbdwlsjkjcfkjeghiefsjugwnqg0f0h65g9h5gaqc46mgmh4fvgvgq94gvgy6o6odb84nugygqh4gvahfi9ygydwjgdrgwec925w92fl'
    }
  },
  Sarpanch: {
    weights: [400, 500, 600, 700, 800, 900],
    italic: false,
    ascent: 1.05,
    descent: 0.35,
    advances: {
      400: '7m7r9cqchytvn85o9c9ccmhs5tb463aqit9ah6i8i3hmi4eaifi9635tidiwidfzumiyj9hwjbgbfeihko8kgfijeznyjzihiihdj3i0fpizj4t5ijhihg8tag8thzfxbzhfhfgahfh5ach5hg7y7pgr7yqshfh8hphia8g0a6hfggokgqg1e5b77wb7ll',
      700: '7m96clqeikw7nx71a2a2epja7obq7wcojfasi0ivj3idisfcixiv7w7ojdjwjdguvok1jtirjvgzgbj5l59mh8jofpp2khjbj4iqjnilg7jljruijeiuht9tcj9ti4hcfdi3i3h3i3hyb5hyi48q8lhr8vrgi3hzi9i5bhgpayi3h8pdh6h1etbq8pbzm3'
    }
  },
  Fondamento: {
    weights: [400],
    italic: true,
    ascent: 1.006,
    descent: 0.378,
    advances: {
      400: '6s7f9hekehqbtg5fcqcwdkdz6kg06eclk1a8eveyigf2hhdbgehe7i7kccglcfe5kmj1grivl2fdeom7ml9y9nm4f7u2orntgmnxjgfpgxnejytemdh2gx9ncu9q91dj6pcmf9cufxbva4d6f37u7deh7il8fieyfdfzc0bb99fveiksesfgccbt77bteq'
    }
  },
  DenkOne: {
    weights: [400],
    italic: false,
    ascent: 1.034,
    descent: 0.216,
    advances: {
      400: '6s8fd9hwfvn1gs6r9b9bdtda8ebj85d3fw9afvfydpf4fqdyfyft8383awcqawfvscenfhg9glc8c8fjgp8cdsexb4kygrgefagefhfpcygaf7nxf9f9dh91d391eqgv97eqexefewef8meher7p7rdn7ylzeneoeremcxeb8oeqd0khdad0b6ai6waii4'
    }
  },
  ComicNeueAngular: {
    weights: [400],
    italic: false,
    ascent: 0.942,
    descent: 0.267,
    advances: {
      400: '9w5v9ellhjkyj46cb7b7cbcz9jd06weehsc8fafzf4gcfwenfxfw7o9ygiergifsnqi1hgi9huhperlejpcvdrgre9orhtj2fvkrh8hdf8jqfqp4ioi6hz9hee9hemdyemeqfeetfcfd9yf8eq6v9feg70nffmflf4f9bvdib3f2d5ivdtemdbb47tb4in'
    }
  },
  Balthazar: {
    weights: [400],
    italic: false,
    ascent: 0.796,
    descent: 0.222,
    advances: {
      400: '5k7t8leccnnkga4o7w7wclea5u8s5v89ey9vctc1d7c6d9b6d5d95v5veteaetadmofpf7fihrf2drh3im7vawf8bqlcioiuejiufddwcxhkfaojfndycu6e896eflakbycndqbndgcd8rdpe56w6fcp6wkze5dcdgct99aj75e5bjhvaub2b58iac8if8'
    }
  },
  GrenzeGotisch: {
    weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
    italic: false,
    ascent: 1.1,
    descent: 0.38,
    advances: {
      400: '4f798jfhdnpsfi4d6v6v8yhh62945f9vdeafc8asd3atcbbjc5cb5g5gg3gng3b6m3gif3cffiepdkecgla5agfkceo2gaf2egf2gbe2cdg9deiudbcfdy6p8f6pefdr55bjcf9kcgb979bwcn6c63cf6dj5d6clcich8ma37scxb6h8bdb9ax7x5p7xfs',
      700: '4j839sfceboxgb517k7k92h06j8u64aje0abcab6d8arcpbxcmcp6464fzgafzcuohh7g8d4glf5eiezhmamawgrdbp7hbfzfkfzh6fad9h8eykoe1e1ft7h917heqcm5sced2aad7bt85cgd3716pd76ujzdtdddad39qam8wdqc3inclc4bb8q6a8qgc'
    }
  }
} as const satisfies Record<string, RobloxFontMetrics>

export type RobloxFontFamily = keyof typeof ROBLOX_FONTS
